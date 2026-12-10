import { useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { Input, InputNumber } from 'antd';

/**
 * One directly-editable cell of the indented BOM — click the quantity, type, press Enter.
 *
 * ---------------------------------------------------------------------------------
 * WHY A CELL EDITOR AND NOT JUST THE FORM
 * ---------------------------------------------------------------------------------
 * The modal is the right place to edit a LINE: find number, effectivity, alternates and
 * option conditions belong together, and several of them only make sense beside each other.
 * It is the wrong place to fix a 2 that should be a 3. Building a product structure means
 * walking down an assembly correcting quantities, and through the form that is open, click,
 * type, save, wait, repeat — four interactions and a round trip for one character. The
 * engineers who do this all day do it in a spreadsheet instead, and then the spreadsheet is
 * the real BOM.
 *
 * So the short single-value fields are editable where they are displayed, and the form keeps
 * everything that needs context. Notes is deliberately NOT one of these: it is a paragraph
 * shown ellipsised in a 90px column, and a one-line input over the top of that would hide
 * most of what it was about to overwrite.
 *
 * ---------------------------------------------------------------------------------
 * THE FOUR THINGS THAT MAKE AN INLINE EDITOR TRUSTWORTHY
 * ---------------------------------------------------------------------------------
 *  1. Enter and blur both commit, and committing twice sends one request (`busyRef`). A
 *     user who presses Enter and immediately clicks another cell must not fire two PATCHes
 *     whose responses can land out of order.
 *  2. An unchanged value sends NOTHING. Every save is an audit row, and "somebody edited
 *     this line" is a lie when all they did was click it and press Enter.
 *  3. Escape abandons the draft, and a FAILED save keeps the editor open with the draft
 *     intact. A 409 on a duplicate find number is a correctable mistake — throwing away
 *     what was typed and reverting the cell is the one response that makes it worse.
 *  4. A required field refuses to commit blank rather than sending a blank. Quantity and
 *     find number have no empty state; `refDesignators` does, and clearing it means null.
 */

/** What a cell holds. `null` is "cleared", and only the optional fields accept it. */
export type BomCellValue = string | number | null;

export interface EditableBomCellProps {
  /** The saved value — where the draft starts, and what "unchanged" is measured against. */
  value: BomCellValue;
  /** How the cell reads when it is not being edited: text, warning icons and all. */
  children: ReactNode;
  /**
   * `decimal` for a quantity, `integer` for a find number, `text` for anything typed.
   * Decides the control and the parsing, not the styling.
   */
  kind: 'decimal' | 'integer' | 'text';
  /** The field in words, for the accessible name — "quantity", "find number". */
  label: string;
  /** False renders `children` and nothing else: no affordance, no handlers, no focus stop. */
  editable: boolean;
  /** Smallest acceptable number. A quantity of 0 is not a quantity. */
  min?: number;
  /** Blank is rejected unless this says otherwise. True only for the optional text fields. */
  allowEmpty?: boolean;
  placeholder?: string;
  /** Right-align the editor to match a numeric column. */
  align?: 'left' | 'right';
  /**
   * Commits. RESOLVE to close the editor, REJECT to keep it open with the draft intact —
   * the caller reports the error (it has the message component), this decides what happens
   * to what the user typed.
   */
  onSave: (next: BomCellValue) => Promise<void>;
}

export default function EditableBomCell({
  value,
  children,
  kind,
  label,
  editable,
  min,
  allowEmpty = false,
  placeholder,
  align = 'left',
  onSave,
}: EditableBomCellProps): JSX.Element {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<BomCellValue>(value);
  const [saving, setSaving] = useState(false);
  // Guards the one case where two commits race: Enter starts a save, and the click that
  // moves focus away fires blur while that save is still in flight.
  const busyRef = useRef(false);

  if (!editable) return <>{children}</>;

  const open = () => {
    setDraft(value);
    setEditing(true);
  };

  const cancel = () => {
    setEditing(false);
    setDraft(value);
  };

  const commit = async () => {
    if (busyRef.current) return;

    const next: BomCellValue =
      kind === 'text' ? (typeof draft === 'string' ? draft.trim() || null : null) : draft;

    // Nothing typed into a field that has no empty state: treat Enter as "I am done here",
    // not as "store a blank". Reverting is right — blank was never a value the cell held.
    if (!allowEmpty && (next === null || next === '')) {
      cancel();
      return;
    }
    // Rule 2 above. `==` would be wrong (1 vs '1'); these are same-typed by construction.
    if (next === value) {
      setEditing(false);
      return;
    }

    busyRef.current = true;
    setSaving(true);
    try {
      await onSave(next);
      setEditing(false);
    } catch {
      // Left open ON PURPOSE, with the draft still in it — see rule 3 above.
    } finally {
      busyRef.current = false;
      setSaving(false);
    }
  };

  /*
   * Both keys here, rather than Enter through antd's `onPressEnter`.
   *
   * `onPressEnter` is typed on InputNumber (it comes from rc-input-number) and does not fire:
   * pressing Enter in a quantity cell did nothing at all, no request, editor still open. It
   * works on `Input` and not on `InputNumber`, which is the worst version of a prop to rely
   * on — it looks correct in the two-thirds of the component where it is tested. `onKeyDown`
   * reaches both controls, so there is one key path for one behaviour.
   */
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      cancel();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      void commit();
    }
    // Arrow keys inside a number input must not reach the table, which reads them as
    // navigation and would scroll the row out from under the editor.
    event.stopPropagation();
  };

  if (editing) {
    /*
     * `minWidth` is the one piece of styling here that is load-bearing.
     *
     * Qty is 64px wide by default and Find # is 72px, and a `size="small"` cell still spends
     * 16px a side on padding — so an editor told only `width: 100%` gets about 32px of usable
     * room and clips a three-digit quantity. Raising the default widths does not fix it
     * either: `useTableColumns` spreads the remembered widths OVER the defaults, and
     * localStorage outlives a deploy, so anyone who has ever dragged a column keeps the old
     * one. The editor therefore takes the width it needs and OVERFLOWS the cell while it is
     * open, drawing briefly over the column beside it. Only one cell edits at a time, and a
     * legible value beats a tidy boundary.
     */
    const shared = {
      autoFocus: true,
      disabled: saving,
      // Lifts the editor above the cells it overflows into. Without it the table paints the
      // NEXT cell's background over the right-hand end of the editor — on a hovered row that
      // background is opaque, so the last digits of a three-figure quantity simply vanish.
      className: 'bom-cell-editor',
      size: 'small' as const,
      onKeyDown,
      onBlur: () => void commit(),
      'aria-label': label,
      style: { width: '100%', minWidth: 96, textAlign: align },
    };
    return kind === 'text' ? (
      <Input
        {...shared}
        value={typeof draft === 'string' ? draft : ''}
        placeholder={placeholder}
        onChange={(event) => setDraft(event.target.value)}
      />
    ) : (
      <InputNumber
        {...shared}
        value={typeof draft === 'number' ? draft : null}
        min={min}
        precision={kind === 'integer' ? 0 : undefined}
        // No stepper. It costs 22px of a 64px column to offer a +1 button for a number the
        // user is already typing, and in a quantity column it invites a click-to-increment
        // that saves on blur — an edit nobody decided to make.
        controls={false}
        placeholder={placeholder}
        onChange={(next) => setDraft(next ?? null)}
      />
    );
  }

  /*
   * A focus stop, not a <button>. The cell's contents already include links and warning
   * icons with their own tooltips, and nesting those inside a button is invalid markup that
   * breaks both. `role="button"` with the keyboard handlers wired is the accessible shape
   * that leaves the contents alone.
   */
  return (
    <span
      className="bom-cell-edit"
      role="button"
      tabIndex={0}
      aria-label={`Edit ${label}`}
      onClick={open}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          open();
        }
      }}
    >
      {children}
    </span>
  );
}

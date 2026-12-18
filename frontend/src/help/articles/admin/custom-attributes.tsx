import type { HelpArticle } from '../../types';
import { Btn, Em, Field, H2, H3, Link, Note, P, Path, Role, SeeAlso, Steps, Term, UL, Warn } from '../../prose';

/**
 * Sources: CONTRACTS.md "T7 Attributes" and "T9 RBAC specifics";
 * backend/src/routes/attributes.ts (the name pattern and 40-character cap, the per-category
 * uniqueness 409, LIST options, the per-type value validation and its exact messages, the
 * cascade on delete);
 * frontend/src/pages/AttributeDefsAdmin.tsx (every label and confirm text quoted below);
 * frontend/src/components/part/AttributesPanel.tsx (the Attributes tab, Edit attributes,
 * the red "required" tag on an empty value); frontend/src/App.tsx (RequireAdmin on
 * /admin/attributes); frontend/src/components/meta.tsx (the category and type labels).
 *
 * Deliberately NOT written: catalog import cannot target a custom attribute in this
 * codebase. CatalogTargetField in backend/src/routes/catalog.ts is the ten fixed columns
 * only, and nothing enforces `required` on any write path — see the note in the article.
 */
export const article: HelpArticle = {
  slug: 'custom-attributes',
  title: 'Custom attributes per part category',
  group: 'admin',
  summary:
    'Adding the fields your parts actually need — thickness, finish, voltage — to one category at a time, and what each field type accepts.',
  keywords: [
    'attribute',
    'attributes',
    'custom field',
    'user defined field',
    'udf',
    'udas',
    'property',
    'properties',
    'specification',
    'spec',
    'metadata',
    'class',
    'classification',
    'thickness',
    'finish',
    'voltage',
    'dropdown',
    'picklist',
    'schema',
  ],
  appRoutes: ['/admin/attributes', '/parts/:id'],
  body: () => (
    <>
      <P>
        A part in TurboPLM carries a fixed set of fields out of the box: part number, name,
        description, category, unit of measure and unit cost. Everything else your trade needs to
        record about a part — sheet thickness, plating, operating voltage, RoHS status — is a{' '}
        <Term word="custom attribute">a field you define, attached to one part category</Term>.
      </P>
      <P>
        Attributes belong to a category, not to the whole workspace. A thickness defined on
        Mechanical never appears on a Software part, and never has to be left blank there. That
        is the whole reason the definitions are filed by category rather than kept in one long
        list.
      </P>

      <H2>Who does what</H2>
      <P>
        Only an <Role>ADMIN</Role> creates, changes or deletes a definition, at{' '}
        <Link to="/admin/attributes">Admin &rsaquo; Attributes</Link>. The Admin menu is not shown
        to anyone else, and typing the address directly sends a non-admin back to the dashboard.
      </P>
      <P>
        Filling the values in needs an <Role>ENGINEER</Role> or <Role>ADMIN</Role> role. A{' '}
        <Role>VIEWER</Role> sees the values but gets no <Btn>Edit attributes</Btn> button.
      </P>

      <H2>Defining an attribute</H2>
      <Steps
        items={[
          {
            title: 'Pick the category first',
            detail: (
              <>
                The <Field>Part category</Field> selector at the top of{' '}
                <Path>Admin &rsaquo; Attributes</Path> decides which definitions you are looking
                at and which category a new one lands on. The choices are Assembly, Mechanical,
                Electrical, Purchased, Raw material and Software.
              </>
            ),
          },
          {
            title: 'Click New attribute',
            detail: 'The dialog is titled "New attribute" and has five fields.',
          },
          {
            title: 'Name — the internal identifier',
            detail:
              'Lower case letters, digits and underscores, starting with a letter, at most 40 characters: finish_colour, wall_thickness_mm. It must be unique within its category. This is the only field you cannot change later, so pick it deliberately.',
          },
          {
            title: 'Label — what people read',
            detail:
              'The text shown on the part page. This one can be reworded whenever you like: "Wall thickness (mm)".',
          },
          {
            title: 'Type, and Choices if the type is a list',
            detail:
              'Text, Number, Date, Yes/No or List of choices. Choosing List of choices reveals a Choices field — type each allowed value and press Enter. A list with no choices is refused.',
          },
          {
            title: 'Required and Sort order, then Create',
            detail:
              'Sort order is a plain integer; definitions appear on the part in sort order, then alphabetically by label, so leaving everything at 0 gives you alphabetical order. Required is explained below.',
          },
        ]}
      />
      <Note>
        The <Field>Name</Field> field is greyed out when you reopen a definition with{' '}
        <Btn>Edit</Btn>. Label, type, choices, required and sort order can all be changed; the
        internal name is fixed once the definition exists. If you need a different name, create a
        new definition and delete the old one — and read the warning about deleting first.
      </Note>

      <H3>What each type accepts</H3>
      <P>
        Values are checked against the definition&apos;s type when the part is saved, and a value
        that does not fit is refused with a message naming the label.
      </P>
      <UL
        items={[
          <>
            <Path>Text</Path> — anything. No validation at all.
          </>,
          <>
            <Path>Number</Path> — must parse as a finite number, otherwise{' '}
            <Em>&ldquo;Wall thickness&rdquo; must be a number</Em>. The part page gives you a
            numeric field.
          </>,
          <>
            <Path>Date</Path> — a date picker on the part page; a value that is not a readable
            date is refused with <Em>must be a valid date</Em>.
          </>,
          <>
            <Path>Yes/No</Path> — a switch. It reads back as Yes or No on the part.
          </>,
          <>
            <Path>List of choices</Path> — a dropdown limited to the choices you supplied. Anything
            else is refused with <Em>must be one of: </Em> followed by the list, which is also the
            quickest way to see what the choices currently are.
          </>,
        ]}
      />

      <H3>What &ldquo;Required&rdquo; actually does</H3>
      <P>
        It marks the attribute. In the definitions table the row gets a red{' '}
        <Path>required</Path> tag, and on a part where the value is still empty the value column
        shows a red <Path>required</Path> tag instead of a dash — so the gap is visible to whoever
        opens the part.
      </P>
      <Warn>
        Nothing refuses a save because a required attribute is blank. There is no gate on
        releasing a revision, on a change order, or anywhere else. Treat it as a prompt to the
        person filling the part in, not as a rule the system enforces.
      </Warn>

      <H2>Filling values in on a part</H2>
      <Steps
        items={[
          {
            title: 'Open the part and go to the Attributes tab',
            detail:
              'The tab appears when the part’s category has at least one definition. An administrator sees the tab on every part, empty when the category has none — which is a quick way to check whether you defined the attribute on the category you meant.',
          },
          {
            title: 'Click Edit attributes',
            detail:
              'The dialog lists every definition for the category, in sort order, with the field type it was defined as.',
          },
          {
            title: 'Fill in what you know and click Save',
            detail:
              'Leaving a field empty is fine — it is stored as no value, and the part page shows a dash. Clearing a field that had a value removes the value.',
          },
        ]}
      />
      <Note>
        Attribute values are part data, not revision data. They are not versioned, they are not
        frozen when a revision is released, and changing one does not create a revision. If a
        value has to be controlled — a tested breakdown voltage, say — it belongs in a released
        document or on the drawing, not only here.
      </Note>

      <H2>Changing a part&apos;s category</H2>
      <P>
        A part&apos;s category is editable from <Btn>Edit</Btn> on the part page. Move a part to a
        different category and it immediately shows that category&apos;s attributes instead. The
        values recorded under the old category are not shown any more, but they are not thrown
        away either: move the part back and they reappear.
      </P>

      <H2>Changing or deleting a definition</H2>
      <P>
        <Btn>Edit</Btn> reopens the dialog. Two changes are worth thinking about before you make
        them, because neither goes back and re-checks the values already stored:
      </P>
      <UL
        items={[
          'Changing the type. A Text attribute holding "approx 3" that you switch to Number keeps that value. It is only re-validated the next time someone saves that part, and then it is refused until they fix it.',
          'Removing a choice from a list. Parts already carrying the removed value keep it, and it stays visible on the part page — but the dropdown no longer offers it, so nobody can set it again.',
          'Switching a List of choices to any other type discards the choices. Switching back means typing them in again.',
        ]}
      />
      <Warn>
        <Btn>Delete</Btn> removes the definition and every value stored against it on every part,
        in one step. The confirmation says so — <Em>All values stored on parts for this attribute
        will be deleted too</Em> — and there is no undo and no export of what was lost. If you
        only want the field to stop being used, rename its label to say so, or clear the values
        you care about into a document first.
      </Warn>

      <H2>When something is refused</H2>
      <UL
        items={[
          <>
            <Em>Attribute &ldquo;wall_thickness&rdquo; already exists for category MECHANICAL</Em>{' '}
            (409) — that internal name is taken on this category. The same name on a different
            category is fine; uniqueness is per category, not workspace-wide.
          </>,
          <>
            <Em>
              name must be lowercase letters, digits and underscores (starting with a letter), at
              most 40 characters
            </Em>{' '}
            — a capital letter, a space, a hyphen or a leading digit. The dialog catches most of
            these before it sends.
          </>,
          <>
            <Em>options are required for a LIST attribute</Em> — a list type with no choices. Add
            at least one.
          </>,
          <>
            <Em>&ldquo;Finish&rdquo; does not apply to SOFTWARE parts</Em> (400) — a value was
            sent for a definition belonging to a different category than the part. From the screen
            this only happens if somebody changed the part&apos;s category in another tab while
            your dialog was open; reload the part.
          </>,
          <>
            No <Btn>New attribute</Btn> button, or the address bounces you to the dashboard — you
            are not an <Role>ADMIN</Role>. Ask an administrator to add the definition; you can
            still fill the values in once it exists.
          </>,
        ]}
      />

      <SeeAlso
        slugs={[
          'working-with-parts',
          'access-groups-and-item-access',
        ]}
      />
    </>
  ),
};

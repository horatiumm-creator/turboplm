import type { HelpArticle } from '../../types';
import { Btn, Field, H2, H3, Note, P, Path, SeeAlso, Term, UL, Warn } from '../../prose';

export const article: HelpArticle = {
  slug: 'ebom-mbom-and-cbom',
  title: 'eBOM, mBOM and cBOM: three structures, one product',
  group: 'concepts',
  summary:
    'This tool keeps the CAD structure, the engineering structure and the manufacturing structure as three separate lists, and gives you two views that compare them.',
  keywords: [
    'bill of materials',
    'parts list',
    'as-designed',
    'as-planned',
    'as-built',
    'engineering bom',
    'manufacturing bom',
    'cad bom',
    'reconciliation',
    'step',
    'iges',
    'brep',
    'assembly',
    'scrap',
    'consumable',
    'process plan',
  ],
  appRoutes: ['/parts/:id'],
  body: () => (
    <>
      <P>
        Most disagreements about a product structure are not disagreements at all: they are two
        people reading two different lists. This tool keeps three, names them separately, and
        never quietly merges them. The tabs on a part page run in the order the information is
        produced — <Path>cBOM</Path>, then <Path>eBOM</Path>, then{' '}
        <Path>mBOM / Manufacturing</Path>.
      </P>
      <UL
        items={[
          <>
            <Term word="cBOM">the assembly structure read out of a CAD file.</Term> Design drew
            it; nobody typed it.
          </>,
          <>
            <Term word="eBOM">what engineering designed.</Term> These are the BOM lines on the
            revision you have selected — the structure that gets released.
          </>,
          <>
            <Term word="mBOM">what manufacturing consumes, and where.</Term> The process plan's
            operations, and the materials each operation uses.
          </>,
        ]}
      />
      <P>
        They are separate because they genuinely differ. The mBOM knows that four fasteners go on
        at operation 30 and that two per hundred are lost to stripped threads; the eBOM only knows
        there are four. The mBOM carries thread-lock, which no engineer would put on a drawing
        parts list. The cBOM contains whatever the modeller called the product in the CAD file,
        which may not yet be a part at all.
      </P>

      <H2>The cBOM: what the CAD file says</H2>
      <P>
        The <Path>cBOM</Path> tab reads the assembly out of a CAD file attached to this part or
        revision on the <Path>Documents</Path> tab. It reads STEP, IGES and BREP files — the
        extensions .step, .stp, .iges, .igs, .brep and .brp. With nothing readable attached, the
        tab says "No readable CAD model is linked to this part".
      </P>
      <P>
        The structure is extracted once and stored against that document version, not re-read on
        every page view. A document version never changes, so its cBOM cannot drift away from the
        file it came from. The selector in the <Path>CAD structure</Path> card picks which version
        you are looking at, and <Btn>Re-read</Btn> runs the extraction again for that version.
      </P>
      <P>Two things the card may say instead of a tree:</P>
      <UL
        items={[
          '"The CAD kernel could not read this file" — the extraction failed, and the reason is printed underneath.',
          '"This file carries no readable product structure" — the file was read but holds no assembly, which is the normal answer for a single solid part or a drawing.',
        ]}
      />
      <P>
        Where a CAD assembly places the same component several times, the rows collapse into one
        line with the number of instances as its quantity — a STEP file repeats an instanced part
        once per placement, and a BOM wants four, not four rows.
      </P>
      <Note>
        Matching a CAD product name to a part happens every time you look at the tab, and is never
        stored. The name is matched against part numbers first, then against part names, both
        ignoring case. A name that matches more than one part stays unmatched rather than guessing,
        and shows the <Path>No part</Path> tag. Because nothing is stored, a part you create
        after the upload starts matching immediately.
      </Note>

      <H2>The eBOM</H2>
      <P>
        The <Path>eBOM</Path> tab is the structure of the revision you have selected.{' '}
        <Btn>Add component</Btn> adds a line; the first level is editable and deeper levels come
        from each child's own resolved revision, so to change them you open the child part.
      </P>
      <P>
        <Btn>Import from CAD</Btn> opens <Path>Import eBOM from CAD</Path>. The proposal table
        tags every row <Path>Add</Path>, <Path>Quantity</Path>, <Path>Remove</Path>,{' '}
        <Path>No part</Path> or <Path>Unchanged</Path>, and nothing is written until you press the
        button in the corner, which counts what it is about to do — <Btn>Apply 6 changes</Btn>.
        Three checkboxes decide what that count includes:
      </P>
      <UL
        items={[
          '"Import every level — each sub-assembly into its own part\'s In Work revision". Left off, only the immediate children of the CAD root are imported, and the count of deeper nodes is reported as a note rather than an error.',
          '"Create parts for the N unmatched product(s) and add them", which creates a part per unmatched CAD name and then adds it.',
          '"Remove the N eBOM line(s) absent from the CAD assembly". Off by default, and deliberately so: a partial CAD export must not be able to strip your eBOM.',
        ]}
      />

      <H2>The mBOM</H2>
      <P>
        The <Path>mBOM / Manufacturing</Path> tab holds one process plan per revision:{' '}
        <Btn>Add operation</Btn> for a step, and <Btn>Add material</Btn> inside an operation for
        what that step consumes. Two fields on a material are what make the mBOM more than a copy
        of the eBOM:
      </P>
      <UL
        items={[
          <>
            <Field>Scrap %</Field> — expected process loss on that material at that operation.
          </>,
          <>
            <Field>Consumable</Field> — a manufacturing-only material such as adhesive, solder or
            thread-lock. It is tagged <Path>Consumable</Path> in the materials table instead of{' '}
            <Path>Component</Path>.
          </>,
        ]}
      />
      <P>
        <Btn>Generate from eBOM</Btn> creates the plan if there is not one, then appends a single
        operation named "Assembly" consuming every eBOM line that no operation already consumes.
        It is safe to press twice: with nothing left to add it refuses with "Every eBOM line is
        already consumed by an operation" rather than creating an empty operation. With an empty
        eBOM it refuses with "Add eBOM lines before generating a manufacturing plan".
      </P>

      <H2>The two reconciliation views</H2>
      <P>
        Comparing the three structures is the point of keeping them apart. Each comparison lives
        next to the structure it is checking.
      </P>

      <H3>cBOM against eBOM</H3>
      <P>
        The <Path>cBOM &harr; eBOM</Path> card sits under the CAD tree. It compares the top level
        of the CAD assembly — the immediate children of the root product — against this revision's
        eBOM lines, one row per part or per unmatched CAD name:
      </P>
      <UL
        items={[
          <>
            <Path>Aligned</Path> — the model and the eBOM agree.
          </>,
          <>
            <Path>Quantity differs</Path> — both have it, with different quantities.
          </>,
          <>
            <Path>Not on eBOM</Path> — modelled in CAD, never released to the eBOM.
          </>,
          <>
            <Path>Not in model</Path> — on the eBOM but absent from the CAD assembly.
          </>,
          <>
            <Path>No part</Path> — a CAD product with no part behind it, so there is nothing to
            compare.
          </>,
        ]}
      />
      <P>
        Below it, <Path>Compare CAD versions</Path> diffs this CAD version against another one of
        the same document, tagging each occurrence <Path>Added</Path>, <Path>Removed</Path>,{' '}
        <Path>Quantity</Path> or <Path>Unchanged</Path>. Rows are keyed by the full path
        through the tree, so a part used in two places is two rows. Both versions need a readable
        structure for the comparison to run.
      </P>

      <H3>eBOM against mBOM</H3>
      <P>
        The <Path>eBOM &harr; mBOM</Path> card sits above the operations list. One row per part
        appearing in either structure, worst first, with the eBOM quantity, the mBOM quantity, a
        separate <Path>With scrap</Path> figure, and the operations that consume it:
      </P>
      <UL
        items={[
          <>
            <Path>Aligned</Path> — the quantities agree.
          </>,
          <>
            <Path>Quantity differs</Path> — the eBOM and the mBOM disagree on how many are used.
          </>,
          <>
            <Path>Not consumed</Path> — on the eBOM, but no operation consumes it. The plan is
            incomplete, and this is the one to fix first.
          </>,
          <>
            <Path>Not on eBOM</Path> — consumed by an operation, absent from the eBOM, and not
            flagged as a consumable.
          </>,
          <>
            <Path>Consumable</Path> — manufacturing-only material, expected to be absent from the
            eBOM.
          </>,
        ]}
      />

      <H2>Two things that look like defects and are not</H2>
      <P>
        The status of a row is decided on the nominal quantity, before any scrap is applied. A
        material set to 2 % scrap reads as <Path>Aligned</Path> against an eBOM quantity of 100,
        and the scrapped-up 102 appears in the <Path>With scrap</Path> column for planning. Scrap
        is expected process loss, not a disagreement about the design.
      </P>
      <P>
        A material flagged <Path>Consumable</Path> gets its own status rather than reading as an
        mBOM-only defect. The count of consumables is reported separately, so a plan whose only
        mBOM-only entries are adhesive and solder still reports "The manufacturing plan covers the
        eBOM".
      </P>

      <Warn>
        The eBOM and the process plan belong to the revision, so both are editable only while it is
        In Work. Once it is In Review or Released, <Btn>Add component</Btn>,{' '}
        <Btn>Add operation</Btn>, <Btn>Import from CAD</Btn> and <Btn>Generate from eBOM</Btn>
        disappear and the server refuses the write with "Revision B is RELEASED and cannot be
        modified". The cBOM is unaffected — it belongs to the CAD file, not the revision.
      </Warn>

      <SeeAlso
        slugs={[
          'parts-and-revisions',
          'lifecycle-and-the-edit-gate',
          'effectivity-alternates-and-find-numbers',
          'process-plans-and-the-mbom',
        ]}
      />
    </>
  ),
};

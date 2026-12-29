import type { HelpArticle } from '../../types';
import { Btn, Field, H2, Note, OL, P, Path, SeeAlso, Steps, Strong, UL, Warn } from '../../prose';

export const article: HelpArticle = {
  slug: 'freecad',
  title: 'FreeCAD: from model to BOM',
  group: 'product',
  summary:
    'FreeCAD models reach TurboPLM as STEP: export the assembly, attach it to the part, and import the structure into the eBOM. There is nothing to install on either side.',
  keywords: [
    'freecad',
    'fcstd',
    'open source cad',
    'step export',
    'ap214',
    'ap242',
    'assembly workbench',
    'assembly4',
    'a2plus',
    'partdesign',
    'app link',
    'label',
    'cad bom',
    'import from cad',
    'cbom',
    'kicad',
    'mechanical cad',
  ],
  appRoutes: ['/parts/:id'],
  body: () => (
    <>
      <P>
        FreeCAD and TurboPLM already work together, and neither one needs a plugin for it. FreeCAD
        writes STEP; TurboPLM reads STEP. Export the assembly, attach the file to the part, and the{' '}
        <Path>cBOM</Path> tab shows the structure FreeCAD drew — ready to compare against the eBOM
        and import.
      </P>
      <P>
        The whole of the integration is the export settings and one naming habit. Both are below,
        and both matter more than they look: get them wrong and the structure arrives with no names
        to match on.
      </P>

      <H2>Exporting the assembly</H2>
      <Steps
        items={[
          {
            title: 'Select the top-level object',
            detail:
              'The assembly container, the Assembly workbench object, or whichever object holds the structure you want. Exporting with nothing selected exports the whole document, including anything you were only using as scaffolding.',
          },
          {
            title: 'File → Export, and choose STEP with colors (*.step *.stp)',
            detail:
              'Either AP214 or AP242 works. AP242 is the newer schema and the one to prefer if you have a choice.',
          },
          {
            title: 'Check the STEP export settings once, in Edit → Preferences → Import-Export → STEP',
            detail:
              'These are global preferences, so this is a one-off. The three that matter are listed below.',
          },
        ]}
      />
      <UL
        items={[
          <>
            <Field>Use legacy export function</Field> must be <Strong>off</Strong>. The legacy
            exporter writes the shapes without the assembly structure around them, so the whole
            model arrives as one flat list of solids with nothing to group them. This is the single
            setting most likely to make a good model import badly.
          </>,
          <>
            <Field>Export invisible objects</Field> is usually best <Strong>off</Strong>. Hidden
            construction geometry is not part of the product, and anything exported becomes a cBOM
            row asking to be matched to a part.
          </>,
          <>
            <Field>Ignore instance names</Field> must be <Strong>off</Strong>. TurboPLM matches on
            the names in the file; discarding them leaves nothing to match.
          </>,
        ]}
      />

      <H2>Put the part number in the Label</H2>
      <P>
        When FreeCAD exports, each object’s <Field>Label</Field> — the name you see in the model
        tree — becomes the product name in the STEP file. That name is what TurboPLM matches
        against, and it tries the part number first, then the part name.
      </P>
      <P>
        So label the objects with their part numbers. A body labelled{' '}
        <Field>BRK-0042</Field> matches that part exactly; one labelled{' '}
        <Field>Bracket v3 FINAL</Field> matches nothing, and arrives as a row you have to resolve by
        hand. If you prefer a readable tree, put the number first and the description after it — the
        match is on the whole label, so keep the number exact.
      </P>
      <Note>
        A label that matches more than one part stays unmatched on purpose. TurboPLM will not guess
        which part you meant, because guessing is how the wrong part ends up on a released BOM.
      </Note>

      <H2>Importing the structure</H2>
      <OL
        items={[
          <>
            Open the part, go to <Path>Documents</Path> and upload the <Field>.step</Field> file with
            category <Field>CAD model</Field>.
          </>,
          <>
            Open the <Path>cBOM</Path> tab. The structure appears once the file has been read, with
            each product shown against the part it matched.
          </>,
          <>
            Press <Btn>Import from CAD</Btn>. You get a proposal, not a result: every row is marked{' '}
            <Field>Add</Field>, <Field>Quantity</Field>, <Field>Remove</Field>, <Field>No part</Field>{' '}
            or <Field>Unchanged</Field>.
          </>,
          <>Review it, then apply. Nothing is written to the eBOM until you do.</>,
        ]}
      />
      <P>
        Re-exporting after a design change works the same way: upload the new file as a new version
        of the same document, and the next import compares against what is on the BOM now.
      </P>

      <H2>What TurboPLM reads, and what it does not</H2>
      <P>
        Worth knowing before you trust an import, because the limits are in the CAD kernel rather
        than in your model:
      </P>
      <UL
        items={[
          <>
            <Strong>One level at a time.</Strong> A sub-assembly arrives as a single row, without
            its contents. That row matches a part as any other does, but its children are not read —
            so the sub-assembly’s own structure has to be imported from that part, using that
            part’s own CAD file. The <Field>Import every level</Field> option is switched off when
            the file has no deeper level to give.
          </>,
          <>
            <Strong>Repeated components become a quantity.</Strong> Eight instances of the same screw
            arrive as one row with quantity 8, not eight rows — as long as they are separate
            instances in the model. A pattern that fuses its copies into one solid is one product,
            and arrives as quantity 1.
          </>,
          <>
            <Strong>Linked documents are not followed.</Strong> If your assembly links parts from
            other FreeCAD documents, export the top-level object with those links resolved, so the
            geometry and names land in the one STEP file. A file that only references other
            documents has little in it to read.
          </>,
          <>
            <Strong>Nothing is written back.</Strong> TurboPLM never modifies your model. Part
            numbers, revisions and lifecycle live here; the CAD file stays yours.
          </>,
        ]}
      />
      <Warn>
        <Field>.FCStd</Field> files can be stored and versioned in <Path>Documents</Path> like any
        other file, but their structure is not read — the cBOM comes from STEP. Keep the{' '}
        <Field>.FCStd</Field> as the source of truth for the model and export a STEP alongside it
        for the BOM.
      </Warn>
      <P>
        TurboPLM is not a file vault and does not try to be one. It will not lock a file, check it
        out, or stop two people editing the same model — use git or FreeCAD’s own tooling for that.
        What it holds is the part, the revision, the structure and the release state.
      </P>

      <SeeAlso
        slugs={[
          'ebom-mbom-and-cbom',
          'kicad-and-altium-boms',
          'building-the-ebom',
          'documents-and-the-vault',
          'working-with-parts',
        ]}
      />
    </>
  ),
};

import express from 'express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import authRouter from './routes/auth';
import partsRouter from './routes/parts';
import duplicatesRouter from './routes/duplicates';
import bomRouter from './routes/bom';
import processRouter from './routes/process';
import ecnsRouter from './routes/ecns';
import compareRouter from './routes/compare';
import documentsRouter from './routes/documents';
import ecrsRouter from './routes/ecrs';
import sourcingRouter from './routes/sourcing';
import attributesRouter from './routes/attributes';
import baselinesRouter from './routes/baselines';
import costRouter from './routes/cost';
import usersRouter from './routes/users';
import auditRouter from './routes/audit';
import notificationsRouter from './routes/notifications';
import searchRouter from './routes/search';
import myWorkRouter from './routes/mywork';
import emailRouter from './routes/email';
import requirementsRouter from './routes/requirements';
import workflowsRouter from './routes/workflows';
import partStagesRouter from './routes/partStages';
import integrationRouter from './routes/integration';
import erpRouter from './routes/erp';
import variantsRouter from './routes/variants';
import analyticsRouter from './routes/analytics';
import qualityRouter from './routes/quality';
import signaturesRouter from './routes/signatures';
import unitsRouter from './routes/units';
import traceabilityRouter from './routes/traceability';
import catalogRouter, { seedCatalogMappings } from './routes/catalog';
import materialsRouter from './routes/materials';
import markupRouter from './routes/markup';
import serviceRouter from './routes/service';
import projectsRouter from './routes/projects';
import rfqRouter from './routes/rfq';
import accessRouter from './routes/access';
import portalRouter from './routes/portal';
import { startEmailDispatcher } from './lib/mailer';
import { startWebhookDispatcher } from './lib/webhooks';
import statsRouter from './routes/stats';
import aiRouter from './routes/ai';
import complianceRouter from './routes/compliance';
import obsolescenceRouter from './routes/obsolescence';
import waiversRouter from './routes/waivers';
import releaseRouter from './routes/release';
import releaseRecordRouter from './routes/releaseRecord';
import releaseCascadeRouter from './routes/releaseCascade';
import replaceRouter from './routes/replace';
import bomBulkRouter from './routes/bomBulk';
import bomImportRouter from './routes/bomImport';
import collabRouter from './routes/collab';
import activityRouter from './routes/activity';
import riskRouter from './routes/risk';
import qualificationRouter from './routes/qualification';
import { requireAuth } from './middleware/auth';
import { apiKeyAuth } from './middleware/apikey';
import { requireWriteRole } from './middleware/rbac';
import { auditMiddleware } from './middleware/audit';
import { errorMiddleware } from './lib/errors';

const app = express();
app.use(cors({ origin: true, credentials: true }));
// Bulk ERP imports post whole CSV files in the JSON body, so the 100 KB
// body-parser default is far too small for a real item master.
app.use(express.json({ limit: process.env.JSON_BODY_LIMIT || '25mb' }));
app.use(cookieParser());

app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});
app.use('/api/auth', authRouter);
// All other /api routes: X-API-Key machine auth (when present) or cookie
// session; VIEWERs read-only; mutations audited.
// The supplier portal mounts BEFORE the internal auth chain: its routes carry their own
// `requireSupplierAuth` and must not be run through `requireAuth`, which would 401 every
// external caller. Nothing below this line is reachable without an internal session.
app.use('/api', portalRouter);

app.use('/api', apiKeyAuth, requireAuth, requireWriteRole, auditMiddleware);
/*
 * AHEAD of partsRouter, and that is load-bearing: `GET /parts/:id` is a matching route for
 * `/parts/duplicates`, and Express takes the first match. Mounted after it, every request to
 * the duplicate shortlist is answered by `idParam('duplicates')` with `400 Invalid id`.
 */
app.use('/api', duplicatesRouter);
app.use('/api', partsRouter);
app.use('/api', bomRouter);
app.use('/api', processRouter);
app.use('/api', ecnsRouter);
app.use('/api', compareRouter);
app.use('/api', documentsRouter);
app.use('/api', ecrsRouter);
app.use('/api', sourcingRouter);
app.use('/api', attributesRouter);
app.use('/api', baselinesRouter);
app.use('/api', costRouter);
app.use('/api', usersRouter);
app.use('/api', auditRouter);
app.use('/api', notificationsRouter);
app.use('/api', searchRouter);
app.use('/api', myWorkRouter);
app.use('/api', emailRouter);
app.use('/api', requirementsRouter);
app.use('/api', workflowsRouter);
app.use('/api', partStagesRouter);
app.use('/api', integrationRouter);
app.use('/api', erpRouter);
app.use('/api', variantsRouter);
app.use('/api', analyticsRouter);
app.use('/api', qualityRouter);
app.use('/api', signaturesRouter);
app.use('/api', unitsRouter);
app.use('/api', traceabilityRouter);
app.use('/api', catalogRouter);
app.use('/api', materialsRouter);
app.use('/api', markupRouter);
app.use('/api', serviceRouter);
app.use('/api', projectsRouter);
app.use('/api', rfqRouter);
app.use('/api', accessRouter);
app.use('/api', statsRouter);
/*
 * Mounted inside the same chain as every other feature router, so the AI endpoints are
 * subject to the same session, role and audit middleware. They read this deployment's own
 * data as the signed-in user; none of them is a separate surface.
 */
app.use('/api', aiRouter);
app.use('/api', complianceRouter);
app.use('/api', obsolescenceRouter);
app.use('/api', waiversRouter);
app.use('/api', releaseRouter);
app.use('/api', releaseRecordRouter);
app.use('/api', releaseCascadeRouter);
app.use('/api', replaceRouter);
app.use('/api', bomBulkRouter);
app.use('/api', bomImportRouter);
app.use('/api', collabRouter);
app.use('/api', activityRouter);
app.use('/api', riskRouter);
app.use('/api', qualificationRouter);
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Not found' });
});
app.use(errorMiddleware);

// The tests drive this app in-process through supertest, so binding a port and
// starting the background dispatchers must only happen when this file is the
// program being run — not when it is imported.
if (require.main === module) {
  const port = Number(process.env.PORT || 4000);
  app.listen(port, () => {
    console.log(`TurboPLM API listening on :${port}`);
    startEmailDispatcher();
    startWebhookDispatcher();
    // Rule V5 — built-in vendor presets, upserted by name so a restart never duplicates
    // them. Deliberately not awaited: a preset seed must not delay serving requests, and a
    // failure here leaves manual column mapping working.
    void seedCatalogMappings().catch((err) =>
      console.error('Could not seed catalog mappings:', err)
    );
  });
}

export default app;

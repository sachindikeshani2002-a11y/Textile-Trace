import cors from 'cors';
import express from 'express';
import { env } from './config/env.js';
import { errorHandler } from './middleware/errorHandler.js';
import { notFound } from './middleware/notFound.js';
import healthRoutes from './routes/healthRoutes.js';
import { createAuthRoutes } from './routes/authRoutes.js';
import { authResponseHeaders } from './middleware/authenticate.js';
import { createAdministrationRoutes } from './routes/administrationRoutes.js';
import { createProductRoutes } from './routes/productRoutes.js';
import { createSupplierRoutes } from './routes/supplierRoutes.js';
import { createEvidenceRoutes } from './routes/evidenceRoutes.js';
import { createSupplyChainEventRoutes } from './routes/supplyChainEventRoutes.js';
import { createPassportManagementRoutes, createPublicPassportRoutes } from './routes/passportRoutes.js';
import { publicPassportOrigin } from './config/passport.js';
import { createAdminDashboardRoutes, createTenantDashboardRoutes } from './routes/dashboardRoutes.js';

const app = express();
const allowedOrigins = new Set([env.frontendOrigin]);
const passportOrigin = publicPassportOrigin(process.env.PUBLIC_PASSPORT_FRONTEND_URL, env.nodeEnv);
const publicPassportPath = '/api/v1/passports';

if (env.nodeEnv !== 'production') {
  allowedOrigins.add('http://127.0.0.1:5173');
  allowedOrigins.add('http://localhost:5173');
}

app.disable('x-powered-by');
app.use(cors<express.Request>((req, callback) => {
  const origin = req.get('Origin');
  const publicPassportRequest = req.path === publicPassportPath || req.path.startsWith(publicPassportPath + '/');
  if (!origin || allowedOrigins.has(origin) || (publicPassportRequest && origin === passportOrigin)) {
    callback(null, { origin: true });
    return;
  }

  callback(Object.assign(new Error('Origin is not allowed by CORS.'), { status: 403 }));
}));
app.use('/api/v1/auth', authResponseHeaders);
app.use('/api/v1/admin', authResponseHeaders);
app.use('/api/v1/organisations', authResponseHeaders);
app.use(express.json({ limit: '1mb' }));

app.use('/api/v1/health', healthRoutes);
app.use('/api/v1/auth', createAuthRoutes());
const evidenceRoutes = createEvidenceRoutes();
const productScope = '/api/v1/organisations/:organisationId/products/:productId';
app.use(productScope, evidenceRoutes);
app.use(productScope + '/supply-chain-events', createSupplyChainEventRoutes());
app.use(productScope + '/passport', createPassportManagementRoutes());
app.use(publicPassportPath, createPublicPassportRoutes(passportOrigin));
app.use('/api/v1/organisations/:organisationId/products', createProductRoutes());
app.use('/api/v1/dashboard', createAdminDashboardRoutes());
app.use('/api/v1/organisations/:organisationId/dashboard', createTenantDashboardRoutes());
app.use('/api/v1/organisations/:organisationId', createSupplierRoutes());
app.use('/api/v1', createAdministrationRoutes());
app.use(notFound);
app.use(errorHandler);

export default app;

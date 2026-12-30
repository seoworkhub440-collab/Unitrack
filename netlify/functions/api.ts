import serverless from 'serverless-http';
import { createApiApp } from '../../server/app.ts';

const app = createApiApp();

export const handler = serverless(app, {
  request(req: { url?: string; originalUrl?: string }) {
    if (req.url?.startsWith('/.netlify/functions/api')) {
      req.url = req.url.replace(/^\/\.netlify\/functions\/api/, '/api') || '/api';
    }
    if (req.originalUrl?.startsWith('/.netlify/functions/api')) {
      req.originalUrl = req.originalUrl.replace(/^\/\.netlify\/functions\/api/, '/api') || '/api';
    }
  },
});

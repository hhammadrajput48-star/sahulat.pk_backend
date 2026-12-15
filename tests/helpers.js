import express from 'express';
import cookieParser from 'cookie-parser';
import { errorHandler, notFoundHandler } from '../src/middleware/errorHandler.js';

export function makeTestApp(register) {
  const app = express();
  app.use(cookieParser());
  app.use(express.json({ limit: '100kb' }));
  register(app);
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

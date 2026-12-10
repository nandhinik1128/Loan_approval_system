import app from './app.js';
import { env } from './config/env.js';
import { seedDemoData } from './services/seedService.js';
import { connectStore } from './services/store.js';
import { shutdownOcr } from './services/ocrService.js';
import { shutdownStore } from './services/store.js';

async function start() {
  const store = await connectStore();
  console.log(`Database ready (${store.adapter}: ${store.path})`);

  if (env.demoMode && (await seedDemoData())) {
    console.log('Seeded demo users and applications.');
  }

  const server = app.listen(env.port, () => {
    console.log(`Loan approval API running on port ${env.port}`);
  });

  // Graceful shutdown: stop accepting requests, let in-flight ones finish, then close the DB and the OCR worker.
  const stop = () => {
    server.close(async () => {
      await shutdownOcr();
      shutdownStore();
      process.exit(0);
    });
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

start().catch((error) => {
  console.error(error);
  process.exit(1);
});

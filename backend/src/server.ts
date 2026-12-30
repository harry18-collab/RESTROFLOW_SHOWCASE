import app from './app.js';
import { env } from './config/env.js';
import { prisma } from './config/database.js';

async function startServer() {
  try {
    // Test database connection
    await prisma.$connect();
    console.log('✓ Database connected successfully');

    // Local development only: Vercel imports the default app export directly.
    app.listen(env.port, () => {
      console.log('✓ RestroFlow Backend started');
      console.log(`  Environment: ${env.nodeEnv}`);
      console.log(`  Port: ${env.port}`);
      console.log(`  Health check: http://localhost:${env.port}/api/health`);
    });
  } catch (error) {
    console.error('✗ Failed to start server:', error);
    process.exit(1);
  }
}

startServer();

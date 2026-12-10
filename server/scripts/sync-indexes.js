import { connectDB, disconnectDB } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { Ticket } from '../src/models/Ticket.js';

async function main() {
  await connectDB(env.MONGODB_URI);
  try {
    const dropped = await Ticket.syncIndexes();
    console.log('Ticket indexes synced successfully.', { dropped });
  } finally {
    await disconnectDB();
  }
}

main().catch((err) => {
  console.error('Failed to sync Ticket indexes:', err);
  process.exit(1);
});

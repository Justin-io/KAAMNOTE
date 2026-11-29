import 'dotenv/config';
import { createKaamnoteServer } from './src/server/app';

async function startServer() {
  const { server } = await createKaamnoteServer({
    enableVite: process.env.NODE_ENV !== 'production',
  });

  const PORT = Number(process.env.PORT) || 3000;
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`KAAMNOTE Server & Live API Bridge listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();

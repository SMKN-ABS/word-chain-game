import { createServer } from 'node:net';
import { networkInterfaces } from 'node:os';
import { spawn } from 'node:child_process';

const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';

function getNetworkAddress() {
  const addresses = Object.values(networkInterfaces())
    .flat()
    .filter((address) => address?.family === 'IPv4' && !address.internal)
    .map((address) => address.address);

  return addresses.find((address) => (
    address.startsWith('10.')
    || address.startsWith('192.168.')
    || address.startsWith('172.')
  )) || addresses[0] || 'localhost';
}

function findAvailablePort(startPort) {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', (error) => {
      if (error.code === 'EADDRINUSE') {
        findAvailablePort(startPort + 1).then(resolve, reject);
      } else {
        reject(error);
      }
    });
    probe.listen(startPort, '0.0.0.0', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

const roomPort = await findAvailablePort(Number(process.env.ROOM_PORT || 3001));
const clientPort = await findAvailablePort(Number(process.env.VITE_PORT || 5173));
const networkAddress = getNetworkAddress();
const childEnvironment = {
  ...process.env,
  ROOM_PORT: String(roomPort),
  VITE_CLIENT_PORT: String(clientPort),
  VITE_PUBLIC_HOST: networkAddress,
  VITE_ROOM_SERVER_PORT: String(roomPort),
};
const viteArguments = [
  'run',
  'dev:client',
  '--',
  '--host',
  '0.0.0.0',
  '--port',
  String(clientPort),
  ...process.argv.slice(2),
];
const processes = [
  spawn(npmCommand, viteArguments, { env: childEnvironment, stdio: 'inherit' }),
  spawn(process.execPath, ['room-server.mjs'], { env: childEnvironment, stdio: 'inherit' }),
];

console.log(`Using room server port ${roomPort}.`);
console.log(`Share this network address: http://${networkAddress}:${clientPort}`);

function shutdown() {
  processes.forEach((child) => child.kill('SIGTERM'));
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.on('exit', shutdown);

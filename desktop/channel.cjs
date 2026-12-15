// Only the packager and its tests read these switches. Installed builds use
// the bundled product name, independent of the environment they run in.
const dev = process.argv.includes('--dev') || process.env.CELLS_DESKTOP_CHANNEL === 'dev';
const productName = dev ? 'cells.garden-dev' : 'cells.garden';
const appId = dev ? 'garden.cells.desktop.dev' : 'garden.cells.desktop';
module.exports = { dev, productName, appId };

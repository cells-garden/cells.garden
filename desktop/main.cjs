const { app, BrowserWindow, Menu, Tray, ipcMain, nativeImage, protocol, screen, session, shell } = require('electron');
const { join, extname } = require('node:path');
const { readFile } = require('node:fs/promises');
const { popupBounds } = require('./position.cjs');
const pkg = require('./package.json');
const dev = !app.isPackaged || pkg.dev === true;
const label = dev ? 'cells.garden Dev' : 'cells.garden';
let quickAdd = process.argv.includes('--quick-add');

const root = app.isPackaged ? join(__dirname, 'ui') : join(__dirname, '..', 'dist-ext');
const origin = 'garden://app/';
const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png', '.woff2': 'font/woff2' };
const icon = size => nativeImage.createFromPath(join(root, 'icons', 'icon-' + size + '.png'));
let tray, popup, garden, anchor;
let height = 368;
let quitting = false;
let lastBlur = 0;
// Main process only. The renderer never receives the tray or a native window.
exports.getTray = () => tray;

// Keep preview builds separate from the installed app, including its single
// instance lock, login, local garden, drafts and Windows taskbar identity.
app.setName(dev ? 'cells.garden-dev' : pkg.productName);
if (process.platform === 'win32') app.setAppUserModelId(pkg.appId ?? 'garden.cells.desktop.dev');
protocol.registerSchemesAsPrivileged([{
    scheme: 'garden', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
}]);

function place(opening = false) {
    if (opening || !anchor) {
        // Linux status indicators expose no bounds. Keep the same anchor while typing.
        if (process.platform === 'linux') {
            const area = screen.getPrimaryDisplay().workArea;
            anchor = { x: area.x + area.width - 1, y: area.y, width: 0, height: 0 };
        } else {
            const bounds = tray.getBounds();
            anchor = bounds.width || bounds.height ? bounds : { ...screen.getCursorScreenPoint(), width: 0, height: 0 };
        }
    }
    const { workArea } = screen.getDisplayNearestPoint({ x: anchor.x, y: anchor.y });
    popup.setBounds(popupBounds(anchor, workArea, height));
}

function openGarden() {
    popup?.hide();
    if (!garden || garden.isDestroyed()) garden = makeWindow(false);
    if (garden.isMinimized()) garden.restore();
    garden.show();
    garden.focus();
}

function togglePopup() {
    if (popup.isVisible()) return popup.hide();
    // On Windows a click on the tray icon blurs the popup before the click arrives.
    if (Date.now() - lastBlur < 180) return;
    showPopup();
}

function showPopup() {
    place(true);
    popup.show();
    popup.focus();
    popup.webContents.send('garden:capture');
}

function makeWindow(compact) {
    const win = new BrowserWindow({
        title: label, icon: icon(128), show: false, autoHideMenuBar: true,
        ...(compact ? {
            width: 320, height, frame: false, alwaysOnTop: true, skipTaskbar: true,
            resizable: false, maximizable: false, fullscreenable: false,
        } : { width: 1100, height: 780, minWidth: 340, minHeight: 420 }),
        webPreferences: {
            preload: join(__dirname, 'preload.cjs'),
            contextIsolation: true, sandbox: true, nodeIntegration: false,
            additionalArguments: dev ? ['--garden-dev'] : [],
        },
    });
    win.on('page-title-updated', event => event.preventDefault());
    win.on('close', event => {
        if (quitting) return;
        event.preventDefault();
        win.hide();
    });
    if (compact) win.on('blur', () => {
        lastBlur = Date.now();
        win.hide();
    });
    const contents = win.webContents;
    contents.on('will-navigate', event => event.preventDefault());
    contents.on('will-redirect', event => event.preventDefault());
    contents.setWindowOpenHandler(({ url }) => {
        const target = new URL(url);
        if (target.protocol === 'https:' || target.protocol === 'mailto:') {
            void shell.openExternal(target.href).catch(() => {});
        }
        return { action: 'deny' };
    });
    void win.loadURL(origin + (compact ? 'popup.html' : 'newtab.html'));
    return win;
}

async function start() {
    // Both views share one persistent origin. Serve only immutable bundled UI files.
    const csp = app.isPackaged ? await readFile(join(root, 'csp.txt'), 'utf8')
        : JSON.parse(await readFile(join(root, 'manifest.json'), 'utf8')).content_security_policy.extension_pages;
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, respond) => respond(false));
    session.defaultSession.setPermissionCheckHandler(() => false);
    protocol.handle('garden', async request => {
        const url = new URL(request.url);
        const file = url.pathname.slice(1);
        const type = types[extname(file)];
        if (url.host !== 'app' || !type || !/^(?:popup\.html|newtab\.html|(?:assets|icons)\/[\w.-]+)$/.test(file)) {
            return new Response(null, { status: 404 });
        }
        try {
            return new Response(await readFile(join(root, file)), { headers: {
                'Content-Type': type, 'Content-Security-Policy': csp, 'X-Content-Type-Options': 'nosniff',
            } });
        } catch { return new Response(null, { status: 404 }); }
    });
    const fromPopup = event => event.sender === popup.webContents && event.senderFrame === popup.webContents.mainFrame;
    ipcMain.on('garden:resize', (event, size) => {
        if (!fromPopup(event) || !Number.isInteger(size) || size < 320 || size > 600) return;
        height = size;
        if (popup.isVisible()) place();
    });
    ipcMain.on('garden:open', event => { if (fromPopup(event)) openGarden(); });
    ipcMain.on('garden:dismiss', event => { if (fromPopup(event)) popup.hide(); });
    tray = new Tray(icon(process.platform === 'darwin' ? 16 : 32));
    tray.setToolTip(label);
    const menu = Menu.buildFromTemplate([
        { label: 'Add a task', click: showPopup },
        { label: 'Open garden', click: openGarden },
        { type: 'separator' },
        { label: 'Quit ' + label, click: () => app.quit() },
    ]);
    tray.on('click', togglePopup);
    if (process.platform === 'linux') tray.setContextMenu(menu);
    else tray.on('right-click', () => tray.popUpContextMenu(menu));
    popup = makeWindow(true);
    if (process.platform === 'win32' && app.isPackaged) {
        // The Windows taskbar menu also works when the tray icon is hidden.
        app.setUserTasks([{
            program: process.execPath, arguments: '--quick-add', title: 'Add a task',
            description: 'Open the ' + label + ' task widget', iconPath: process.execPath, iconIndex: 0,
        }]);
    }
    if (quickAdd) showPopup();
    else openGarden();
    app.on('activate', openGarden);
}

if (!app.requestSingleInstanceLock({ quickAdd })) app.quit();
else {
    app.on('second-instance', (_event, _argv, _cwd, data) => {
        quickAdd = data?.quickAdd === true;
        if (!popup) return; // Startup will honor the last requested surface.
        if (quickAdd) showPopup();
        else openGarden();
    });
    app.on('before-quit', () => { quitting = true; });
    app.whenReady().then(start).catch(error => {
        console.error(error);
        app.exit(1);
    });
}

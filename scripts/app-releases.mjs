/** Version 0.3.1 shipped all clients under one tag. Future plugin releases
 * contain only the files that Obsidian downloads. */
export function appTag(version) {
    if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Invalid release version');
    return version === '0.3.1' ? version : 'apps-' + version;
}

export function desktopDownloads(template, version) {
    const tag = appTag(version);
    return template.replace('/releases/download/0.3.1/', '/releases/download/' + tag + '/')
        .replace('/releases/tag/0.3.1"', '/releases/tag/' + tag + '"');
}

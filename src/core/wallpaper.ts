/** Keep the mapped void tile at its original path and add native exports by filename. */
export function wallpaperChoices(files: Record<string, string>) {
    const patterns = Object.entries(files).map(([path, url]) => {
        const name = path.slice(path.lastIndexOf('/') + 1);
        const label = name.replace(/\.png$/i, '').replaceAll('_', ' ').replace(/^./, c => c.toUpperCase());
        return { value: name, label, image: `url("${url}")` };
    }).sort((a, b) => a.label.localeCompare(b.label, 'en', { numeric: true }));
    return [
        { value: 'void_tile.png', label: 'Void tile', image: '' },
        ...patterns.filter(pattern => pattern.value !== 'void_tile.png'),
        { value: 'none', label: 'None', image: 'none' },
    ];
}

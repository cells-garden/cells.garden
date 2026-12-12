import formats from './pip-formats.json' with { type: 'json' };

export type PipFile = { name: string; data: string | Blob };
export const partSize = 3 * 1024 * 1024;

const extensions = Object.values(formats).flat();
export const acceptFiles = extensions.map(ext => '.' + ext).join(',');
const maxBytes = 40 * 1024 * 1024;
const extension = (file: File) => /\.([a-z]+)$/i.exec(file.name)?.[1].toLowerCase() ?? '';
const tooLarge = 'Attach up to 40 MB per message.';

export function checkFiles(files: File[]) {
    if (files.length > 12) return 'Attach up to 12 files at a time.';
    let bytes = 0;
    for (const file of files) {
        if (!file.size) return 'That file is empty.';
        const ext = extension(file);
        if (!extensions.includes(ext)) {
            return 'Choose a PDF, document, spreadsheet, slides, text, code or image file.';
        }
        if (formats.images.includes(ext) || formats.convert.includes(ext)) {
            if (file.size > maxBytes) return 'Choose a photo under 40 MB.';
        } else bytes += file.size;
    }
    if (bytes > maxBytes) return tooLarge;
}

async function resize(file: File) {
    const bitmap = await createImageBitmap(file);
    try {
        const canvas = createEl('canvas');
        const ratio = Math.min(1, 1920 / Math.max(bitmap.width, bitmap.height));
        canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
        canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
        const context = canvas.getContext('2d')!;
        context.fillStyle = '#fff';
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        return await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => {
            if (blob) resolve(blob);
            else reject(new Error('Could not read the photo.'));
        }, 'image/jpeg', 0.84));
    } finally {
        bitmap.close();
    }
}

export function encodeFile(data: Blob) {
    return new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('Could not read the file. Try selecting it again.'));
        reader.onload = () => resolve((reader.result as string).split(',')[1]);
        reader.readAsDataURL(data);
    });
}

export async function prepareFiles(files: File[], signal: AbortSignal) {
    let bytes = 0;
    let inline = 0;
    const attachments: PipFile[] = [];
    for (const file of files) {
        signal.throwIfAborted();
        const ext = extension(file);
        const data = formats.convert.includes(ext) || (formats.images.includes(ext) && file.size > 900_000)
            ? await resize(file).catch(() => { throw new Error('This browser could not open the photo. Try JPEG or PNG.'); }) : file;
        bytes += data.size;
        if (bytes > maxBytes) throw new Error(tooLarge);
        const name = (data === file ? file.name : file.name.replace(/\.\w+$/, '.jpg'))
            .replace(/[\p{Cc}\p{Bidi_Control}/\\]/gu, '_').slice(-160);
        if (inline + data.size <= partSize) {
            inline += data.size;
            attachments.push({ name, data: await encodeFile(data) });
        } else attachments.push({ name, data });
    }
    return attachments;
}

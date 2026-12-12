export type PipFile = { name: string; data: string };

export const acceptFiles = '.pdf,.docx,.txt,.md,.csv,.png,.jpg,.jpeg,.webp';
const maxBytes = 3 * 1024 * 1024;
const image = (file: File) => /\.(?:jpe?g|png|webp)$/i.test(file.name);
const tooLarge = 'Choose smaller files. The limit is 3 MB per message.';

export function checkFiles(files: File[]) {
    if (files.length > 3) return 'Attach up to three files at a time.';
    let bytes = 0;
    for (const file of files) {
        if (!file.size) return 'That file is empty.';
        if (!acceptFiles.split(',').some(ext => file.name.toLowerCase().endsWith(ext))) {
            return 'Choose a PDF, DOCX, TXT, Markdown, CSV, PNG, JPEG or WebP file.';
        }
        if (image(file)) {
            if (file.size > 16 * 1024 * 1024) return 'Choose a photo under 16 MB.';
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

export async function prepareFiles(files: File[], signal: AbortSignal) {
    let bytes = 0;
    const attachments: PipFile[] = [];
    for (const file of files) {
        signal.throwIfAborted();
        const data = image(file) && file.size > 900_000
            ? await resize(file).catch(() => { throw new Error('Could not read the photo. Try another image.'); }) : file;
        bytes += data.size;
        if (bytes > maxBytes) throw new Error(tooLarge);
        const name = (data === file ? file.name : file.name.replace(/\.\w+$/, '.jpg'))
            .replace(/[\p{Cc}\p{Bidi_Control}/\\]/gu, '_').slice(-160);
        const encoded = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onerror = () => reject(new Error('Could not read the file. Try selecting it again.'));
            reader.onload = () => resolve((reader.result as string).split(',')[1]);
            reader.readAsDataURL(data);
        });
        attachments.push({ name, data: encoded });
    }
    return attachments;
}

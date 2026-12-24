/** Word, Excel, PowerPoint and OpenDocument files that become PDFs on this device. */
export const officeExtensions = ['docx', 'doc', 'docm', 'dotx', 'rtf', 'odt', 'xlsx', 'xls', 'xlsm', 'xltx', 'ods', 'pptx', 'ppt', 'pptm', 'ppsx', 'potx', 'odp'] as const;
export const officeAccept = officeExtensions.map(extension => '.' + extension).join(',');
export const extensionOf = (name: string): string => name.split('.').pop()?.toLowerCase() ?? '';
export const isOffice = (file: { name: string }): boolean => (officeExtensions as readonly string[]).includes(extensionOf(file.name));
export const isPicture = (file: { name: string; type?: string }): boolean => /^image\/(png|jpeg)$/.test(file.type ?? '') || /\.(png|jpe?g)$/i.test(file.name);

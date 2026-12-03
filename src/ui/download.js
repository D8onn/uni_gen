// Offers `text` to the user as a downloaded file.
const REVOKE_DELAY_MS = 10000;

export function download(text, filename, type) {
	const url = URL.createObjectURL(new Blob([text], { type }));
	const link = Object.assign(document.createElement("a"), { href: url, download: filename });
	document.body.append(link);
	link.click();
	link.remove();
	setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS); // revoking right after click can cancel the download in some browsers
}

// oaw-audit badge: the compliance badge (SVG and README Markdown) and the ?audit= permalink
// it links to. Pure and deterministic: the same result always gives the same bytes. Zero
// dependencies. cli.mjs and PortDesk's Spec Auditor drawer both use it.

export const PORTDESK_URL = "https://keyrook-labs.github.io/portdesk/";

// Customs emerald, amber and crimson, as in PortDesk's styles.css.
export const BADGE_COLORS = { PASS: "#0B7048", WARN: "#A0601A", FAIL: "#B4322A" };

const INK = "#141C24";
const PAPER = "#F2EDE1";
const CARD = "#FFFDF8";
// The advance of an 11px monospace character. textLength holds each text to this width, so
// a viewer's fallback font cannot overflow the badge.
const CHAR_PX = 6.6;
const LOOPBACK = ["localhost", "127.0.0.1", "[::1]"];

/**
 * Escape a value for XML text or a quoted attribute, dropping characters XML 1.0 forbids.
 *
 * :param value: Any value.
 * :return: Safe text.
 */
export function escapeXml(value) {
  return String(value)
    .replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * The two facts a badge shows. Anything else is refused, so a badge never shows a result
 * the auditor cannot produce.
 *
 * :param report: An audit report, or its summary.
 * :return: {score, status}.
 */
export function badgeResult(report) {
  const { score, status } = report?.summary || report || {};
  if (!Number.isInteger(score) || score < 0 || score > 100 || !Object.hasOwn(BADGE_COLORS, status)) {
    throw new Error("A badge needs an oaw-audit result: a score from 0 to 100 and PASS, WARN or FAIL.");
  }
  return { score, status };
}

const message = ({ score, status }) => `${score}/100 ${status}`;
const oneLine = label => String(label).replace(/\s+/g, " ").trim();

/**
 * The self-contained SVG badge: "oaw-audit" in ink, the result on its status color.
 *
 * :param report: An audit report or summary.
 * :param options: {label} for the left side.
 * :return: SVG text ending in a newline.
 */
export function badgeSvg(report, { label = "oaw-audit" } = {}) {
  const result = badgeResult(report);
  const name = oneLine(label);
  const text = message(result);
  const nameWidth = Math.ceil([...name].length * CHAR_PX);
  const textWidth = Math.ceil(text.length * CHAR_PX);
  const split = 22 + nameWidth + 6;
  const tail = textWidth + 14;
  const width = split + tail;
  const title = escapeXml(`${name}: ${text}`);
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="20" viewBox="0 0 ${width} 20" role="img" aria-label="${title}">`,
    `<title>${title}</title>`,
    `<rect width="${width}" height="20" rx="3" fill="${INK}"/>`,
    `<path d="M${split} 0h${tail - 3}a3 3 0 0 1 3 3v14a3 3 0 0 1-3 3h-${tail - 3}z" fill="${BADGE_COLORS[result.status]}"/>`,
    `<rect x="${split + 2.5}" y="2.5" width="${tail - 5}" height="15" rx="1.5" fill="none" stroke="${CARD}" stroke-opacity="0.4"/>`,
    `<path transform="translate(1 0) scale(0.5)" d="M8 26h24l-4 6H12z M20 8v16 M20 9l9 12H20" fill="none" stroke="${PAPER}" stroke-width="2.6" stroke-linejoin="round"/>`,
    `<g font-family="Menlo,Consolas,'DejaVu Sans Mono',monospace" font-size="11">`,
    `<text x="22" y="14" textLength="${nameWidth}" lengthAdjust="spacingAndGlyphs" fill="${PAPER}">${escapeXml(name)}</text>`,
    `<text x="${split + 7}" y="14" textLength="${textWidth}" lengthAdjust="spacingAndGlyphs" fill="${CARD}" font-weight="bold">${text}</text>`,
    "</g>",
    "</svg>",
    "",
  ].join("\n");
}

/**
 * The file name of a result's badge. site/badges/ holds one for every possible result.
 *
 * :param report: An audit report or summary.
 * :return: Such as "oaw-audit-100-pass.svg".
 */
export function badgeFile(report) {
  const { score, status } = badgeResult(report);
  return `oaw-audit-${score}-${status.toLowerCase()}.svg`;
}

/**
 * Check an address a permalink may audit: https anywhere, or http on this machine.
 *
 * :param value: The address, as typed or read from ?audit=.
 * :return: {ok: true, url} without query or fragment, or {ok: false, reason}.
 */
export function auditTarget(value) {
  const text = typeof value === "string" ? value.trim() : "";
  const refuse = reason => ({ ok: false, reason });
  if (!text) {
    return refuse("There is no address to audit.");
  }
  if (text.length > 2048) {
    return refuse("The address is longer than 2,048 characters.");
  }
  if (/[\u0000-\u0020\u007f]/.test(text)) {
    return refuse("The address has spaces or control characters.");
  }
  if (!/^https?:\/\//i.test(text)) {
    return refuse("Only https:// addresses, or http:// on this machine, can be audited.");
  }
  let url;
  try {
    url = new URL(text);
  } catch (error) {
    return refuse("That is not a valid address.");
  }
  if (url.username || url.password) {
    return refuse("Leave the user name and password out of the address.");
  }
  if (url.protocol === "http:" && !LOOPBACK.includes(url.hostname)) {
    return refuse("Plain http:// is allowed only for localhost, 127.0.0.1 or [::1]. Use https://.");
  }
  url.search = "";
  url.hash = "";
  return { ok: true, url: url.href };
}

const percent = char => `%${char.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`;

/**
 * The link that opens PortDesk's Spec Auditor and audits an address.
 *
 * :param target: The site to audit.
 * :param page: The PortDesk folder to open.
 * :return: The link, or null when auditTarget refuses the address.
 */
export function auditPermalink(target, page = PORTDESK_URL) {
  const checked = auditTarget(target);
  if (!checked.ok) {
    return null;
  }
  const link = new URL(page);
  link.search = "";
  link.hash = "";
  // ":" and "/" may stay readable in a query. Parentheses would end a Markdown link.
  const value = encodeURIComponent(checked.url).replace(/[!'()*]/g, percent).replace(/%3A/g, ":").replace(/%2F/g, "/");
  return `${link.href.replace(/[()]/g, percent)}?audit=${value}`;
}

/**
 * The README snippet: the hosted badge image, linked to a live re-audit of the site.
 *
 * :param report: An audit report or summary.
 * :param options: {label, target: the audited address or null, page: the PortDesk folder
 *   the link opens}.
 * :return: One line of Markdown, without a link when there is no address to re-audit.
 */
export function badgeMarkdown(report, { label = "oaw-audit", target = null, page = PORTDESK_URL } = {}) {
  const result = badgeResult(report);
  const alt = `${oneLine(label)} ${message(result)}`.replace(/[\\`*_[\]<>]/g, "\\$&");
  const image = `![${alt}](${PORTDESK_URL}badges/${badgeFile(result)})`;
  const link = auditPermalink(target, page);
  return link ? `[${image}](${link})` : image;
}

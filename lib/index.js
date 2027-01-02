import { access, copyFile, mkdir, open, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { Readable } from "node:stream";
import { dshHomePath } from "@deepseek-ai/dsh-home-paths";
import { basename, dirname, join } from "node:path";
//#region src/shared/task-highlight.ts
const DEFAULT_TASK_HIGHLIGHT = {
	color: null,
	noticeColor: null,
	opacity: .32
};
function normalizeColor(raw) {
	if (typeof raw !== "string" || !/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(raw)) return null;
	const color = raw.toLowerCase();
	return color.length === 4 ? "#" + color.slice(1).split("").map((c) => c + c).join("") : color;
}
/** Normalize file/RPC values identically in the host and browser halves. */
function normalizeTaskHighlight(raw) {
	const value = raw !== null && typeof raw === "object" ? raw : {};
	return {
		color: normalizeColor(value.color),
		noticeColor: normalizeColor(value.noticeColor),
		opacity: typeof value.opacity === "number" && Number.isFinite(value.opacity) ? Math.min(1, Math.max(0, value.opacity)) : DEFAULT_TASK_HIGHLIGHT.opacity
	};
}
//#endregion
//#region src/host-compat/channel.ts
/** Oldest first. Minimum support is the 0.2.2 series, including prereleases. */
const SUPPORTED_RELEASES = [
	{
		channel: "0.2.2",
		release: "0.2.2-alpha.2"
	},
	{
		channel: "0.2.2",
		release: "0.2.2-alpha.3"
	},
	{
		channel: "0.2.2",
		release: "0.2.2-rc.1"
	},
	{
		channel: "0.2.2",
		release: "0.2.2-rc.2"
	},
	{
		channel: "0.2.2",
		release: "0.2.2-rc.3"
	},
	{
		channel: "0.2.2",
		release: "0.2.2-rc.4"
	},
	{
		channel: "0.2.2",
		release: "0.2.2-rc.5"
	},
	{
		channel: "0.2.3",
		release: "0.2.3-alpha.1"
	},
	{
		channel: "0.2.3",
		release: "0.2.3-alpha.2"
	},
	{
		channel: "0.2.3",
		release: "0.2.3-alpha.3"
	},
	{
		channel: "0.2.3",
		release: "0.2.3-alpha.4"
	},
	{
		channel: "0.3.0",
		release: "0.3.0-alpha.1"
	},
	{
		channel: "0.3.0",
		release: "0.3.0-rc.1"
	},
	{
		channel: "0.3.0",
		release: "0.3.0-rc.2"
	},
	{
		channel: "0.4.0",
		release: "0.4.0-alpha.1"
	},
	{
		channel: "0.4.1",
		release: "0.4.1-alpha.2"
	}
];
const UNKNOWN_HOST_INFO = {
	version: null,
	channel: "unknown"
};
const VERSION_RE = /^(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
function looksLikeVersion(value) {
	return VERSION_RE.test(value);
}
function core(version) {
	const match = VERSION_RE.exec(version);
	return match === null ? null : [
		Number(match[1]),
		Number(match[2]),
		Number(match[3])
	];
}
function compare(a, b) {
	for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
	return 0;
}
const TABLE = SUPPORTED_RELEASES.map((row) => ({
	...row,
	core: core(row.release)
}));
/** A checked patch line uses its line adapter. Unseen patch lines use the
* conservative public-marker adapter; the manifest owns the admission floor. */
function classifyRelease(version) {
	const host = version === null ? null : core(version);
	if (host === null) return {
		channel: "unknown",
		match: "unresolved"
	};
	const sameLine = TABLE.find((row) => compare(row.core, host) === 0);
	if (sameLine !== void 0) return {
		channel: sameLine.channel,
		match: TABLE.some((row) => row.release === version) ? "exact" : "line"
	};
	return {
		channel: "unknown",
		match: "nearest"
	};
}
//#endregion
//#region src/host-compat/detect.ts
/**
* The front door: resolve which DSH release this plugin is running under.
*
* WHY IT RUNS HERE (node) AND NOT IN THE BROWSER
* The optional browser boot release describes the page at startup. Use the
* serving profile's installation for the verdict shared by both halves.
*
* Two sources, most authoritative first:
*   1. `ctx.get('profileContext')?.installAnchor` — the absolute path of the running
*      app's own manifest (`<…>/node_modules/@deepseek-ai/dsh/package.json`; the
*      host passes exactly that file, `new URL('../package.json', import.meta.url)`
*      of its `dsh` package). Whatever process is serving this plugin is what that
*      manifest versioned, so it needs no path guessing. Provided by
*      `dsh-app-boot` only in a dsh-launched profile, hence optional.
*   2. The installed manifest next to the launcher home:
*      `<root>/versions/<ver>/node_modules/@deepseek-ai/dsh/package.json`, reached
*      from `$DSH_HOME`'s `homes/<ver>` layout. For a host that gives no
*      `profileContext`.
* A home directory name alone is user-controlled and says nothing about the
* release. Unresolved versions and unverified lines use the unknown adapter.
*
* @module
*/
const SUPPORTED_HINT = [...new Set(SUPPORTED_RELEASES.map((row) => row.channel))].join(", ");
/** Read the `version` field of a package manifest, or null when the file is
*  missing, unreadable, not JSON or does not declare a release-looking version —
*  every one of which just means "this hop has no answer". */
async function manifestVersion(file) {
	try {
		const raw = JSON.parse(await readFile(file, "utf8"));
		if (raw.name !== "@deepseek-ai/dsh") return null;
		if (typeof raw.version === "string" && looksLikeVersion(raw.version.trim())) return raw.version.trim();
	} catch {}
	return null;
}
/** A custom composition's own version is not the DSH release. */
async function versionFromAnchor(anchor) {
	if (typeof anchor !== "string" || anchor === "") return null;
	if (!/[/\\]package\.json$/.test(anchor)) return null;
	return manifestVersion(anchor);
}
/** Hop 2: the installed manifest two levels up from a launcher home
*  (`<root>/homes/<ver>` → `<root>/versions/<ver>`), or null when the layout does
*  not apply (plain `~/.dsh`, non-launcher hosts). */
async function versionFromLauncher(homeDir) {
	const root = dirname(dirname(homeDir));
	const versionSeg = basename(homeDir);
	if (!looksLikeVersion(versionSeg)) return null;
	return manifestVersion(join(root, "versions", versionSeg, "node_modules", "@deepseek-ai", "dsh", "package.json"));
}
/** The caller retains one promise per plugin mount, including after profile changes. */
async function resolveHostInfo(installAnchor) {
	const version = await versionFromAnchor(installAnchor) ?? await versionFromLauncher(dshHomePath());
	const verdict = classifyRelease(version);
	if (verdict.match === "nearest") console.log(`dsh-any-background: host release ${version} is outside the verified lines, styling it as ${verdict.channel} (supports ${SUPPORTED_HINT})`);
	return {
		version,
		channel: verdict.channel
	};
}
//#endregion
//#region src/shared/rotation.ts
/** ISO week key (Monday-first). */
function isoWeekKey(d) {
	const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
	const day = t.getUTCDay() || 7;
	t.setUTCDate(t.getUTCDate() + 4 - day);
	const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
	const week = Math.ceil(((t.getTime() - yearStart.getTime()) / 864e5 + 1) / 7);
	return `${t.getUTCFullYear()}-W${week}`;
}
/** Whether the pool should advance right now. */
function rotationDue(rot, now = /* @__PURE__ */ new Date()) {
	if (!rot.enabled || rot.items.length === 0) return false;
	if (rot.interval === "reload") return true;
	const last = rot.lastRotate !== null ? new Date(rot.lastRotate) : null;
	if (last === null || isNaN(last.getTime())) return true;
	if (rot.interval === "hourly") return hourKey(last) !== hourKey(now);
	if (rot.interval === "daily") return last.toDateString() !== now.toDateString();
	return isoWeekKey(last) !== isoWeekKey(now);
}
/** Epoch-hour bucket: hourly cadence advances on each full hour boundary
*  (in whole-hour timezones — UTC+8 among them — that is exactly the local
*  on-the-hour tick). */
const hourKey = (d) => Math.floor(d.getTime() / 36e5);
/** Pick the next pool index under the configured mode. */
function pickNextRotationIndex(rot) {
	const n = rot.items.length;
	if (n === 0) return -1;
	if (rot.mode === "shuffle" && n > 1) {
		let idx = rot.current;
		while (idx === rot.current) idx = Math.floor(Math.random() * n);
		return idx;
	}
	return (rot.current + 1) % n;
}
//#endregion
//#region src/index.ts
/**
* Node half of dsh-any-background: file-backed theme persistence.
*
* Owns the `~/.dsh/.dsh-any-background-data/` store and exposes a small RPC
* surface on the dedicated `/dsh-any-background` channel (never the shared
* `/api`, so slash commands stay intact).
*
*   theme-config.json   settings
*   wallpaper.jpg       background image
*   wallpaper.<ext>     background video, named by MIME (mp4/webm/ogv/mov/mkv);
*                       played over HTTP route /dsh-any-background/video and
*                       uploaded to /dsh-any-background/video/upload as raw
*                       bytes — never base64 through the RPC channel.
*/
const name = "dsh-any-background";
const inject = ["connection", "webServer"];
const DATA_DIR = ".dsh-any-background-data";
const CONFIG_FILE = "theme-config.json";
const WALLPAPER_FILE = "wallpaper.jpg";
const ROTATION_DIR = "rotation";
const PROFILE_ASSETS_DIR = "profile-assets";
const VIDEO_ROUTE = "/dsh-any-background/video";
const UPLOAD_ROUTE = "/dsh-any-background/video/upload";
const WALLPAPER_ROUTE = "/dsh-any-background/wallpaper";
const WALLPAPER_UPLOAD_ROUTE = "/dsh-any-background/wallpaper/upload";
const FONT_ROUTE = "/dsh-any-background/font";
const FONT_UPLOAD_ROUTE = "/dsh-any-background/font/upload";
/** Serves one rotation-pool image by name (the export path fetches these). */
const ROTATION_FILE_ROUTE = "/dsh-any-background/rotation/file";
const PROFILE_ASSET_ROUTE = "/dsh-any-background/profile-asset";
const UPLOAD_TMP = "wallpaper.upload.tmp";
const VIDEO_UPLOAD_TMP = "video.upload.tmp";
const FONT_UPLOAD_TMP = "font.upload.tmp";
const VIDEO_DOWNLOAD_TMP = "video.download.tmp";
const WALLPAPER_UPLOAD_MAX = 104857600;
const VIDEO_UPLOAD_MAX = 2147483648;
const FONT_UPLOAD_MAX = 104857600;
const WALLPAPER_FETCH_MAX = 26214400;
const WALLPAPER_FETCH_TIMEOUT = 2e4;
const VIDEO_FETCH_MAX = 2147483648;
const VIDEO_FETCH_TIMEOUT = 6e4;
const VIDEO_FETCH_IDLE_TIMEOUT = 6e4;
function videoFileName(mime) {
	switch (mime) {
		case "video/mp4": return "wallpaper.mp4";
		case "video/webm": return "wallpaper.webm";
		case "video/ogg": return "wallpaper.ogv";
		case "video/quicktime": return "wallpaper.mov";
		case "video/x-matroska": return "wallpaper.mkv";
		default: return "wallpaper.video";
	}
}
const VIDEO_CANDIDATES = [
	"wallpaper.mp4",
	"wallpaper.webm",
	"wallpaper.ogv",
	"wallpaper.mov",
	"wallpaper.mkv",
	"wallpaper.video"
];
/** Reverse of videoFileName for the stray-adoption path below: a config that
*  lost videoMime would otherwise serve the stored file as
*  application/octet-stream, which no <video> element plays. The legacy
*  extensionless name keeps null — its container is unknowable from the name. */
function mimeForVideoFile(name) {
	switch (name) {
		case "wallpaper.mp4": return "video/mp4";
		case "wallpaper.webm": return "video/webm";
		case "wallpaper.ogv": return "video/ogg";
		case "wallpaper.mov": return "video/quicktime";
		case "wallpaper.mkv": return "video/x-matroska";
		default: return null;
	}
}
/** Font slot: one font owns the slot, named by format like the video slot. */
function fontFileName(mime) {
	switch (mime) {
		case "font/woff2": return "font.woff2";
		case "font/woff": return "font.woff";
		case "font/otf": return "font.otf";
		case "font/ttf": return "font.ttf";
		default: return "font.ttf";
	}
}
const FONT_CANDIDATES = [
	"font.woff2",
	"font.woff",
	"font.otf",
	"font.ttf"
];
/** Sniff a font's container format from its leading magic bytes (null when the
*  bytes are not a recognized font — uploads are rejected rather than stored). */
function sniffFontMime(buf) {
	if (buf.length >= 4 && buf[0] === 119 && buf[1] === 79 && buf[2] === 70 && buf[3] === 50) return "font/woff2";
	if (buf.length >= 4 && buf[0] === 119 && buf[1] === 79 && buf[2] === 70 && buf[3] === 70) return "font/woff";
	if (buf.length >= 4 && buf[0] === 79 && buf[1] === 84 && buf[2] === 84 && buf[3] === 79) return "font/otf";
	if (buf.length >= 4 && buf[0] === 0 && buf[1] === 1 && buf[2] === 0 && buf[3] === 0) return "font/ttf";
	return null;
}
const DEFAULT_CONFIG = {
	color: null,
	taskHighlight: { ...DEFAULT_TASK_HIGHLIGHT },
	opacities: {
		bg: 0,
		sidebar: .5,
		card: .5,
		input: .5
	},
	blurs: {
		bg: 0,
		sidebar: 30,
		card: 30,
		settings: 30,
		chat: 30,
		trajectory: 30,
		input: 30,
		panel: 30,
		produced: 30,
		header: 30,
		headerBar: 30
	},
	strokes: {
		bg: {
			width: 0,
			color: "auto",
			customColor: "#808080"
		},
		sidebar: {
			width: 0,
			color: "auto",
			customColor: "#808080"
		},
		card: {
			width: 0,
			color: "auto",
			customColor: "#808080"
		},
		settings: {
			width: 0,
			color: "auto",
			customColor: "#808080"
		},
		chat: {
			width: 0,
			color: "auto",
			customColor: "#808080"
		},
		trajectory: {
			width: 0,
			color: "auto",
			customColor: "#808080"
		},
		input: {
			width: 0,
			color: "auto",
			customColor: "#808080"
		},
		panel: {
			width: 0,
			color: "auto",
			customColor: "#808080"
		},
		produced: {
			width: 0,
			color: "auto",
			customColor: "#808080"
		},
		header: {
			width: 0,
			color: "auto",
			customColor: "#808080"
		},
		headerBar: {
			width: 0,
			color: "auto",
			customColor: "#808080"
		}
	},
	settingsOpacity: .5,
	wallpaperOpacity: 1,
	blur: 0,
	bgState: {
		zoom: 1,
		x: 0,
		y: 0,
		iw: 0,
		ih: 0
	},
	bgStates: {},
	videoBgState: {
		zoom: 1,
		x: 0,
		y: 0,
		iw: 0,
		ih: 0
	},
	backgroundType: "image",
	bgMode: "fit",
	videoMime: null,
	fontMime: null,
	fontEnabled: true,
	generatedBg: null,
	regenerateOnReload: false,
	chatTextOpacity: .5,
	trajectoryOpacity: .5,
	panelOpacity: .5,
	producedOpacity: .5,
	headerOpacity: .5,
	headerBarOpacity: .5,
	captionInk: "auto",
	protectThirdParty: true,
	profiles: [],
	rotation: {
		enabled: false,
		mode: "shuffle",
		interval: "daily",
		current: 0,
		items: [],
		lastRotate: null
	},
	urlRefresh: {
		enabled: false,
		url: "",
		last: null
	},
	schedule: {
		enabled: false,
		mode: "time",
		dayProfile: null,
		nightProfile: null,
		dayStart: "07:00",
		nightStart: "19:00"
	},
	schemeOverride: "auto",
	activeProfile: null
};
const dataDir = () => dshHomePath(DATA_DIR);
const configPath = () => dshHomePath(DATA_DIR, CONFIG_FILE);
const wallpaperPath = () => dshHomePath(DATA_DIR, WALLPAPER_FILE);
const videoPathFor = (mime) => dshHomePath(DATA_DIR, videoFileName(mime));
const fontPathFor = (mime) => dshHomePath(DATA_DIR, fontFileName(mime));
const profileAssetsDir = () => dshHomePath(DATA_DIR, PROFILE_ASSETS_DIR);
const exists = async (p) => {
	try {
		await access(p);
		return true;
	} catch {
		return false;
	}
};
/** Read a file's first bytes for magic-number sniffing (null when unreadable). */
const readHead = async (p, n) => {
	try {
		const head = Buffer.alloc(n);
		const fh = await open(p, "r");
		try {
			const { bytesRead } = await fh.read(head, 0, n, 0);
			return bytesRead === 0 ? null : head.subarray(0, bytesRead);
		} finally {
			await fh.close();
		}
	} catch {
		return null;
	}
};
/** Locate the stored video: the recorded MIME decides the expected name; a
*  legacy extensionless wallpaper.video is renamed on first access. */
async function findVideoFile() {
	const cfg = await readConfig();
	const expected = videoPathFor(cfg.videoMime);
	if (await exists(expected)) return {
		path: expected,
		mime: cfg.videoMime
	};
	for (const name of VIDEO_CANDIDATES) {
		const p = dshHomePath(DATA_DIR, name);
		if (!await exists(p)) continue;
		if (cfg.videoMime !== null && name !== videoFileName(cfg.videoMime)) try {
			await rename(p, expected);
			return {
				path: expected,
				mime: cfg.videoMime
			};
		} catch {
			return null;
		}
		if (cfg.videoMime === null) {
			const mime = mimeForVideoFile(name);
			if (mime !== null) {
				const fresh = await readConfig();
				if (fresh.videoMime !== mime) {
					fresh.videoMime = mime;
					await writeConfig(fresh);
				}
				return {
					path: p,
					mime
				};
			}
		}
		return {
			path: p,
			mime: cfg.videoMime
		};
	}
	return null;
}
function clamp(n, lo, hi, def) {
	return typeof n === "number" && isFinite(n) ? Math.min(hi, Math.max(lo, n)) : def;
}
/** Locate the stored font: the recorded MIME decides the expected name. A
*  stray from a lost config write (or one whose recorded MIME no longer
*  matches the bytes on disk) is adopted by sniffing the file's REAL container
*  magic — never by trusting its name: the old name-based rename moved woff2
*  bytes into font.ttf, and the next lookup then served them as font/ttf. The
*  sniffed answer is renamed into place and persisted, so later lookups
*  resolve by name (mirrors the video slot's recovery). */
async function findFontFile() {
	const cfg = await readConfig();
	if (cfg.fontMime !== null) {
		const expected = fontPathFor(cfg.fontMime);
		if (await exists(expected)) return {
			path: expected,
			mime: cfg.fontMime
		};
	}
	for (const name of FONT_CANDIDATES) {
		const p = dshHomePath(DATA_DIR, name);
		if (!await exists(p)) continue;
		const head = await readHead(p, 4);
		if (head === null) continue;
		const sniffed = sniffFontMime(head);
		if (sniffed === null) continue;
		const target = fontPathFor(sniffed);
		try {
			if (target !== p) {
				await rm(target, { force: true });
				await rename(p, target);
			}
		} catch {
			return null;
		}
		const fresh = await readConfig();
		if (fresh.fontMime !== sniffed) {
			fresh.fontMime = sniffed;
			await writeConfig(fresh);
		}
		return {
			path: target,
			mime: sniffed
		};
	}
	return null;
}
async function fontUrl() {
	return await findFontFile() ? FONT_ROUTE : null;
}
function normalizeBgState(s) {
	return {
		zoom: clamp(s.zoom, .1, 10, 1),
		x: typeof s.x === "number" && isFinite(s.x) ? s.x : 0,
		y: typeof s.y === "number" && isFinite(s.y) ? s.y : 0,
		iw: typeof s.iw === "number" && s.iw > 0 ? s.iw : 0,
		ih: typeof s.ih === "number" && s.ih > 0 ? s.ih : 0
	};
}
/** Keys are the first 16 hex chars of a SHA-256; a wider shape is accepted so a
*  future digest length does not silently drop every entry. */
const BG_KEY_RE = /^[0-9a-f]{8,64}$/;
/** Validate the per-picture framing map. Entries without an intrinsic size are
*  indistinguishable from "never framed" and are dropped rather than restored. */
function normalizeBgStates(raw) {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
	const pairs = Object.entries(raw).filter(([key, value]) => BG_KEY_RE.test(key) && value !== null && typeof value === "object" && !Array.isArray(value)).map(([key, value]) => [key, normalizeBgState(value)]).filter(([, state]) => state.iw > 0 && state.ih > 0);
	const out = {};
	for (const [key, state] of pairs.slice(-60)) out[key] = state;
	return out;
}
/** Coerce an unknown persisted value into a valid ThemeConfig, falling back per-field. */
const STROKE_GROUPS = [
	"bg",
	"sidebar",
	"card",
	"settings",
	"chat",
	"trajectory",
	"input",
	"panel",
	"produced",
	"header",
	"headerBar"
];
const STROKE_COLOR_KEYS = [
	"auto",
	"gray",
	"black",
	"white",
	"theme",
	"custom"
];
const HEX_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
function normalizeStroke(raw) {
	const s = raw ?? {};
	return {
		width: clamp(s.width, 0, 4, 0),
		color: STROKE_COLOR_KEYS.includes(s.color) ? s.color : "auto",
		customColor: typeof s.customColor === "string" && HEX_RE.test(s.customColor) ? s.customColor : "#808080"
	};
}
function normalizeStrokes(raw) {
	const s = raw ?? {};
	const out = {};
	for (const k of STROKE_GROUPS) out[k] = normalizeStroke(s[k]);
	return out;
}
function normalizeConfig(raw) {
	const r = raw ?? {};
	const c = r.color;
	const color = Array.isArray(c) && c.length === 3 && c.every((x) => typeof x === "number" && isFinite(x)) ? [
		clamp(c[0], 0, 360, 220),
		clamp(c[1], 0, 1, .55),
		clamp(c[2], 0, 1, .25)
	] : null;
	const bgType = [
		"image",
		"video",
		"mesh",
		"shader",
		"pattern"
	].includes(r.backgroundType) ? r.backgroundType : DEFAULT_CONFIG.backgroundType;
	const bgMode = [
		"fit",
		"fill",
		"stretch",
		"tile",
		"center"
	].includes(r.bgMode) ? r.bgMode : DEFAULT_CONFIG.bgMode;
	const gen = r.generatedBg && typeof r.generatedBg === "object" ? r.generatedBg : null;
	const generatedBg = gen && gen.type === bgType ? normalizeGeneratedBg(r.generatedBg) : null;
	const legacy = typeof r.opacity === "number" ? r.opacity : null;
	const ops = r.opacities ?? {};
	const bl = r.blurs ?? {};
	const blurs = {};
	for (const k of [
		"bg",
		"sidebar",
		"card",
		"settings",
		"chat",
		"trajectory",
		"input",
		"panel",
		"produced",
		"header",
		"headerBar"
	]) blurs[k] = clamp(bl[k], 0, 60, DEFAULT_CONFIG.blurs[k]);
	return {
		color,
		taskHighlight: normalizeTaskHighlight(r.taskHighlight),
		opacities: {
			bg: clamp(ops.bg, 0, 1, legacy ?? DEFAULT_CONFIG.opacities.bg),
			sidebar: clamp(ops.sidebar, 0, 1, legacy !== null ? Math.min(1, legacy + .08) : DEFAULT_CONFIG.opacities.sidebar),
			card: clamp(ops.card, 0, 1, DEFAULT_CONFIG.opacities.card),
			input: clamp(ops.input, 0, 1, DEFAULT_CONFIG.opacities.input)
		},
		blurs,
		strokes: normalizeStrokes(r.strokes),
		settingsOpacity: clamp(r.settingsOpacity, 0, 1, DEFAULT_CONFIG.settingsOpacity),
		wallpaperOpacity: clamp(r.wallpaperOpacity, 0, 1, DEFAULT_CONFIG.wallpaperOpacity),
		blur: clamp(r.blur, 0, 60, DEFAULT_CONFIG.blur),
		bgState: normalizeBgState(r.bgState ?? {}),
		bgStates: normalizeBgStates(r.bgStates),
		videoBgState: normalizeBgState(r.videoBgState ?? {}),
		backgroundType: bgType,
		bgMode,
		videoMime: typeof r.videoMime === "string" ? r.videoMime : null,
		fontMime: typeof r.fontMime === "string" ? r.fontMime : null,
		fontEnabled: typeof r.fontEnabled === "boolean" ? r.fontEnabled : DEFAULT_CONFIG.fontEnabled,
		generatedBg,
		regenerateOnReload: typeof r.regenerateOnReload === "boolean" ? r.regenerateOnReload : DEFAULT_CONFIG.regenerateOnReload,
		chatTextOpacity: clamp(r.chatTextOpacity, 0, 1, DEFAULT_CONFIG.chatTextOpacity),
		trajectoryOpacity: clamp(r.trajectoryOpacity, 0, 1, DEFAULT_CONFIG.trajectoryOpacity),
		panelOpacity: clamp(r.panelOpacity, 0, 1, DEFAULT_CONFIG.panelOpacity),
		producedOpacity: clamp(r.producedOpacity, 0, 1, DEFAULT_CONFIG.producedOpacity),
		headerOpacity: clamp(r.headerOpacity, 0, 1, DEFAULT_CONFIG.headerOpacity),
		headerBarOpacity: clamp(r.headerBarOpacity, 0, 1, DEFAULT_CONFIG.headerBarOpacity),
		captionInk: r.captionInk === "theme" || r.captionInk === "white" || r.captionInk === "black" ? r.captionInk : "auto",
		protectThirdParty: typeof r.protectThirdParty === "boolean" ? r.protectThirdParty : DEFAULT_CONFIG.protectThirdParty,
		profiles: normalizeProfiles(r.profiles),
		rotation: normalizeRotation(r.rotation),
		urlRefresh: normalizeUrlRefresh(r.urlRefresh),
		schedule: normalizeSchedule(r.schedule),
		schemeOverride: r.schemeOverride === "light" || r.schemeOverride === "dark" ? r.schemeOverride : "auto",
		activeProfile: typeof r.activeProfile === "string" ? r.activeProfile : null
	};
}
function normalizeGeneratedBg(p) {
	if (p.type === "mesh") return {
		type: "mesh",
		seed: typeof p.seed === "number" ? p.seed : 0,
		scale: clamp(p.scale, .3, 3, 1),
		intensity: clamp(p.intensity, 0, 1, .6)
	};
	if (p.type === "shader") return {
		type: "shader",
		preset: [
			"aurora",
			"nebula",
			"noise",
			"starfield"
		].includes(p.preset) ? p.preset : "aurora",
		speed: clamp(p.speed, 0, 2, .3),
		scale: clamp(p.scale, .3, 3, 1),
		seed: typeof p.seed === "number" ? Math.floor(p.seed) : 0
	};
	if (p.type === "pattern") return {
		type: "pattern",
		preset: [
			"dots",
			"waves",
			"poly",
			"rain",
			"contour",
			"meta"
		].includes(p.preset) ? p.preset : "dots",
		density: clamp(p.density, 0, 1, .5),
		scale: clamp(p.scale, .3, 3, 1),
		seed: typeof p.seed === "number" ? Math.floor(p.seed) : 0
	};
	return null;
}
const MAX_PROFILES = 20;
const MAX_ROTATION_ITEMS = 30;
const MAX_THUMB_BYTES = 65536;
const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const PROFILE_ASSET_RE = /^[0-9a-f]{32}\.(jpg|jpeg|png|gif|webp|mp4|webm|ogv|mov|mkv)$/;
function normalizeProfileBackground(raw) {
	if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return void 0;
	const b = raw;
	if (![
		"image",
		"video",
		"mesh",
		"shader",
		"pattern"
	].includes(b.type)) return void 0;
	const type = b.type;
	const generated = b.generatedBg !== null && typeof b.generatedBg === "object" ? normalizeGeneratedBg(b.generatedBg) : null;
	return {
		type,
		mode: [
			"fit",
			"fill",
			"stretch",
			"tile",
			"center"
		].includes(b.mode) ? b.mode : DEFAULT_CONFIG.bgMode,
		generatedBg: generated?.type === type ? generated : null,
		videoMime: typeof b.videoMime === "string" ? b.videoMime : null,
		bgState: normalizeBgState(b.bgState ?? {}),
		videoBgState: normalizeBgState(b.videoBgState ?? {}),
		asset: typeof b.asset === "string" && PROFILE_ASSET_RE.test(b.asset) ? b.asset : null
	};
}
/** Coerce an unknown value into a ProfileAppearance (appearance subset only). */
function normalizeProfileAppearance(raw) {
	const a = raw ?? {};
	const c = a.color;
	const ops = a.opacities ?? {};
	const bl = a.blurs ?? {};
	const blurs = {};
	for (const k of [
		"bg",
		"sidebar",
		"card",
		"settings",
		"chat",
		"trajectory",
		"input",
		"panel",
		"produced",
		"header",
		"headerBar"
	]) blurs[k] = clamp(bl[k], 0, 60, DEFAULT_CONFIG.blurs[k]);
	return {
		color: Array.isArray(c) && c.length === 3 && c.every((x) => typeof x === "number" && isFinite(x)) ? [
			clamp(c[0], 0, 360, 220),
			clamp(c[1], 0, 1, .55),
			clamp(c[2], 0, 1, .25)
		] : null,
		taskHighlight: normalizeTaskHighlight(a.taskHighlight),
		opacities: {
			bg: clamp(ops.bg, 0, 1, DEFAULT_CONFIG.opacities.bg),
			sidebar: clamp(ops.sidebar, 0, 1, DEFAULT_CONFIG.opacities.sidebar),
			card: clamp(ops.card, 0, 1, DEFAULT_CONFIG.opacities.card),
			input: clamp(ops.input, 0, 1, DEFAULT_CONFIG.opacities.input)
		},
		blurs,
		strokes: normalizeStrokes(a.strokes),
		settingsOpacity: clamp(a.settingsOpacity, 0, 1, DEFAULT_CONFIG.settingsOpacity),
		wallpaperOpacity: clamp(a.wallpaperOpacity, 0, 1, DEFAULT_CONFIG.wallpaperOpacity),
		blur: clamp(a.blur, 0, 60, DEFAULT_CONFIG.blur),
		chatTextOpacity: clamp(a.chatTextOpacity, 0, 1, DEFAULT_CONFIG.chatTextOpacity),
		trajectoryOpacity: clamp(a.trajectoryOpacity, 0, 1, DEFAULT_CONFIG.trajectoryOpacity),
		panelOpacity: clamp(a.panelOpacity, 0, 1, DEFAULT_CONFIG.panelOpacity),
		producedOpacity: clamp(a.producedOpacity, 0, 1, DEFAULT_CONFIG.producedOpacity),
		headerOpacity: clamp(a.headerOpacity, 0, 1, DEFAULT_CONFIG.headerOpacity),
		headerBarOpacity: clamp(a.headerBarOpacity, 0, 1, DEFAULT_CONFIG.headerBarOpacity)
	};
}
function normalizeProfiles(raw) {
	if (!Array.isArray(raw)) return [];
	const out = [];
	for (const item of raw.slice(0, MAX_PROFILES)) {
		const p = item ?? {};
		if (typeof p.id !== "string" || p.id.length === 0 || p.id.length > 64) continue;
		if (out.some((e) => e.id === p.id)) continue;
		const background = normalizeProfileBackground(p.background);
		out.push({
			id: p.id,
			name: typeof p.name === "string" && p.name.trim() ? p.name.slice(0, 60) : "Profile",
			createdAt: typeof p.createdAt === "string" ? p.createdAt : "",
			config: normalizeProfileAppearance(p.config),
			...background === void 0 ? {} : { background }
		});
	}
	return out;
}
/** Rotation items live as files under the rotation dir; only the server
*  creates those names, so a stored `file` is accepted only when it is a bare
*  filename with a known image extension (no path traversal). */
function safeRotationFile(name) {
	if (typeof name !== "string" || !/^[\w-]+\.(jpg|jpeg|png|gif|webp)$/i.test(name)) return null;
	return name;
}
function normalizeRotation(raw) {
	const r = raw ?? {};
	const items = [];
	if (Array.isArray(r.items)) for (const item of r.items.slice(0, MAX_ROTATION_ITEMS)) {
		const it = item ?? {};
		const file = safeRotationFile(it.file);
		if (file === null) continue;
		items.push({
			file,
			thumb: typeof it.thumb === "string" && it.thumb.startsWith("data:image/") && it.thumb.length <= MAX_THUMB_BYTES ? it.thumb : ""
		});
	}
	return {
		enabled: r.enabled === true,
		mode: r.mode === "order" ? "order" : "shuffle",
		interval: r.interval === "reload" || r.interval === "hourly" || r.interval === "weekly" ? r.interval : "daily",
		current: typeof r.current === "number" && isFinite(r.current) && r.current >= 0 ? Math.floor(r.current) : 0,
		items,
		lastRotate: typeof r.lastRotate === "string" ? r.lastRotate : null
	};
}
function normalizeUrlRefresh(raw) {
	const r = raw ?? {};
	return {
		enabled: r.enabled === true,
		url: typeof r.url === "string" && /^https?:\/\//i.test(r.url) ? r.url : "",
		last: typeof r.last === "string" ? r.last : null
	};
}
function normalizeSchedule(raw) {
	const r = raw ?? {};
	return {
		enabled: r.enabled === true,
		mode: r.mode === "system" ? "system" : "time",
		dayProfile: typeof r.dayProfile === "string" ? r.dayProfile : null,
		nightProfile: typeof r.nightProfile === "string" ? r.nightProfile : null,
		dayStart: typeof r.dayStart === "string" && HHMM_RE.test(r.dayStart) ? r.dayStart : DEFAULT_CONFIG.schedule.dayStart,
		nightStart: typeof r.nightStart === "string" && HHMM_RE.test(r.nightStart) ? r.nightStart : DEFAULT_CONFIG.schedule.nightStart
	};
}
let dirEnsured = false;
async function ensureDir() {
	if (dirEnsured) return;
	try {
		await mkdir(dataDir(), { recursive: true });
		dirEnsured = true;
	} catch (e) {
		console.warn(`dsh-any-background: cannot create data dir "${dataDir()}"`, e);
	}
}
let configCacheKey = null;
let configCacheValue = null;
function dropConfigCache() {
	configCacheKey = null;
	configCacheValue = null;
}
async function readConfig() {
	await ensureDir();
	const file = configPath();
	let text;
	let key;
	try {
		const st = await stat(file);
		key = {
			mtimeMs: st.mtimeMs,
			size: st.size
		};
		if (configCacheKey !== null && configCacheValue !== null && configCacheKey.mtimeMs === key.mtimeMs && configCacheKey.size === key.size) return configCacheValue;
		text = await readFile(file, "utf8");
	} catch {
		dropConfigCache();
		return structuredClone(DEFAULT_CONFIG);
	}
	try {
		const parsed = normalizeConfig(JSON.parse(text));
		configCacheKey = key;
		configCacheValue = parsed;
		return parsed;
	} catch (e) {
		try {
			const into = `${file}.corrupt-${Date.now()}`;
			await rename(file, into);
			console.warn(`dsh-any-background: theme-config.json was corrupt, archived to "${into}" and reset to defaults`, e);
		} catch {}
		dropConfigCache();
		return structuredClone(DEFAULT_CONFIG);
	}
}
const LEGACY_CONFIG_KEYS = /* @__PURE__ */ new Set(["opacity"]);
const warnedConfigKeys = /* @__PURE__ */ new Set();
function warnUnknownConfigKeys(raw, normalized) {
	if (raw === null || typeof raw !== "object") return;
	const r = raw;
	const warn = (id) => {
		if (warnedConfigKeys.has(id)) return;
		warnedConfigKeys.add(id);
		console.warn(`dsh-any-background: ignoring unknown config field "${id}" (declared in one half only?)`);
	};
	const known = new Set(Object.keys(normalized));
	for (const key of Object.keys(r)) {
		if (known.has(key) || LEGACY_CONFIG_KEYS.has(key)) continue;
		warn(key);
	}
	for (const group of [
		"blurs",
		"opacities",
		"strokes"
	]) {
		const got = r[group];
		if (got === null || typeof got !== "object") continue;
		const have = new Set(Object.keys(normalized[group]));
		for (const key of Object.keys(got)) if (!have.has(key)) warn(`${group}.${key}`);
	}
}
async function writeConfig(config) {
	await ensureDir();
	dropConfigCache();
	const tmp = `${configPath()}.tmp`;
	try {
		const normalized = normalizeConfig(config);
		warnUnknownConfigKeys(config, normalized);
		await writeFile(tmp, JSON.stringify(normalized, null, 2), "utf8");
		await rename(tmp, configPath());
		return true;
	} catch (e) {
		console.error(`dsh-any-background: failed to write "${CONFIG_FILE}"`, e);
		try {
			await rm(tmp, { force: true });
		} catch {}
		return false;
	}
}
/** The wallpaper slot is served over HTTP (never shipped as base64 inside the
*  read RPC): the browser decodes it natively through the same pipeline as any
*  <img>, so boot only transfers a tiny URL instead of the whole image. */
async function wallpaperServeUrl() {
	try {
		return (await stat(wallpaperPath())).size > 0 ? WALLPAPER_ROUTE : null;
	} catch {
		return null;
	}
}
/** Content identity of the active wallpaper (issue #42).
*
*  The serve URL is constant and rotation copies every pool item over the same
*  `wallpaper.jpg`, so neither the URL nor the file name can tell two pictures
*  apart. The bytes can: a SHA-256 prefix is stable across A → B → A even though
*  the slot's mtime/size are rewritten on every copy. Cached by stat stamp so a
*  boot with a multi-MB wallpaper hashes once, not on every `read`. */
let wallpaperKeyCache = null;
async function activeWallpaperKey() {
	try {
		const st = await stat(wallpaperPath());
		if (st.size === 0) return null;
		const stamp = `${st.mtimeMs}:${st.size}`;
		if (wallpaperKeyCache?.stamp === stamp) return wallpaperKeyCache.key;
		const hash = createHash("sha256");
		await new Promise((resolve, reject) => {
			const stream = createReadStream(wallpaperPath());
			stream.on("data", (chunk) => hash.update(chunk));
			stream.on("error", reject);
			stream.on("end", () => resolve());
		});
		const key = hash.digest("hex").slice(0, 16);
		wallpaperKeyCache = {
			stamp,
			key
		};
		return key;
	} catch {
		return null;
	}
}
/** Persist a wallpaper (null removes it); false keeps the previous file. */
async function writeWallpaper(dataUrl) {
	await ensureDir();
	try {
		if (dataUrl === null) {
			await rm(wallpaperPath(), { force: true });
			return true;
		}
		const m = /^data:image\/[a-zA-Z0-9.+-]+;base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
		if (!m) return false;
		await writeFile(wallpaperPath(), Buffer.from(m[1], "base64"));
		return true;
	} catch (e) {
		console.error(`dsh-any-background: failed to write "${WALLPAPER_FILE}"`, e);
		return false;
	}
}
/** Sniff an image's MIME from its leading magic bytes (defaults to JPEG). */
function sniffImageMime(buf) {
	if (buf.length >= 4 && buf[0] === 137 && buf[1] === 80 && buf[2] === 78 && buf[3] === 71) return "image/png";
	if (buf.length >= 3 && buf[0] === 255 && buf[1] === 216 && buf[2] === 255) return "image/jpeg";
	if (buf.length >= 6 && buf[0] === 71 && buf[1] === 73 && buf[2] === 70) return "image/gif";
	if (buf.length >= 12 && buf[0] === 82 && buf[1] === 73 && buf[2] === 70 && buf[3] === 70 && buf[8] === 87 && buf[9] === 69 && buf[10] === 66 && buf[11] === 80) return "image/webp";
	return "image/jpeg";
}
function videoExtForMime(mime) {
	switch (mime) {
		case "video/mp4": return "mp4";
		case "video/webm": return "webm";
		case "video/ogg": return "ogv";
		case "video/quicktime": return "mov";
		case "video/x-matroska": return "mkv";
		default: return null;
	}
}
function profileAssetMime(name) {
	switch (name.split(".").pop()?.toLowerCase() ?? "") {
		case "jpg":
		case "jpeg": return "image/jpeg";
		case "png": return "image/png";
		case "gif": return "image/gif";
		case "webp": return "image/webp";
		case "mp4": return "video/mp4";
		case "webm": return "video/webm";
		case "ogv": return "video/ogg";
		case "mov": return "video/quicktime";
		case "mkv": return "video/x-matroska";
		default: return null;
	}
}
async function ensureProfileAssetsDir() {
	await mkdir(profileAssetsDir(), { recursive: true });
}
async function hashFile(path) {
	const hash = createHash("sha256");
	await new Promise((resolve, reject) => {
		const stream = createReadStream(path);
		stream.on("data", (chunk) => hash.update(chunk));
		stream.on("error", reject);
		stream.on("end", () => resolve());
	});
	return hash.digest("hex").slice(0, 32);
}
/** Copy one active media file into the content-addressed profile asset store.
*  Identical wallpapers share one file even when several profiles reference it. */
async function saveProfileAsset(source, ext) {
	await ensureProfileAssetsDir();
	const file = `${await hashFile(source)}.${ext}`;
	const target = dshHomePath(DATA_DIR, PROFILE_ASSETS_DIR, file);
	if (await exists(target)) return file;
	const tmp = `${target}.${randomUUID()}.tmp`;
	try {
		await copyFile(source, tmp);
		try {
			await rename(tmp, target);
		} catch (e) {
			if (!await exists(target)) throw e;
			await rm(tmp, { force: true });
		}
		return file;
	} catch (e) {
		await rm(tmp, { force: true }).catch(() => void 0);
		throw e;
	}
}
async function handleProfileCapture(payload) {
	const type = payload?.type;
	if (![
		"image",
		"video",
		"mesh",
		"shader",
		"pattern"
	].includes(type)) return {
		ok: false,
		error: "invalid background type"
	};
	if (type !== "image" && type !== "video") return {
		ok: true,
		asset: null,
		videoMime: null
	};
	try {
		if (type === "image") {
			const st = await stat(wallpaperPath()).catch(() => null);
			if (st === null || st.size === 0) return {
				ok: true,
				asset: null,
				videoMime: null
			};
			const head = await readHead(wallpaperPath(), 16);
			if (head === null) return {
				ok: false,
				error: "wallpaper unreadable"
			};
			return {
				ok: true,
				asset: await saveProfileAsset(wallpaperPath(), imageExtFor(sniffImageMime(head))),
				videoMime: null
			};
		}
		const video = await findVideoFile();
		if (video === null) return {
			ok: true,
			asset: null,
			videoMime: null
		};
		const mime = video.mime ?? profileAssetMime(video.path);
		const ext = videoExtForMime(mime);
		if (ext === null) return {
			ok: false,
			error: "unknown video MIME"
		};
		return {
			ok: true,
			asset: await saveProfileAsset(video.path, ext),
			videoMime: mime
		};
	} catch (e) {
		console.error("dsh-any-background: failed to capture a profile background", e);
		return {
			ok: false,
			error: "capture failed"
		};
	}
}
async function removeVideoSlot() {
	await Promise.all(VIDEO_CANDIDATES.map((name) => rm(dshHomePath(DATA_DIR, name), { force: true }).catch(() => void 0)));
}
/** Restore one profile's background into the active slots. */
async function handleProfileActivate(payload) {
	const p = payload ?? {};
	const kind = p.kind;
	if (kind !== "image" && kind !== "video" && kind !== "none") return {
		ok: false,
		error: "invalid background kind"
	};
	const asset = typeof p.asset === "string" && PROFILE_ASSET_RE.test(p.asset) ? p.asset : null;
	if (p.asset !== null && p.asset !== void 0 && asset === null) return {
		ok: false,
		error: "invalid asset name"
	};
	await ensureDir();
	try {
		if (kind === "none") {
			await rm(wallpaperPath(), { force: true });
			await removeVideoSlot();
			return {
				ok: true,
				wallpaperUrl: null,
				wallpaperKey: null,
				videoUrl: null,
				videoMime: null
			};
		}
		if (asset === null) {
			if (kind === "image") await rm(wallpaperPath(), { force: true });
			else await removeVideoSlot();
		} else {
			const source = dshHomePath(DATA_DIR, PROFILE_ASSETS_DIR, asset);
			if (!await exists(source)) return {
				ok: false,
				error: "profile asset missing"
			};
			const mime = profileAssetMime(asset);
			if (kind === "image") {
				if (mime === null || !mime.startsWith("image/")) return {
					ok: false,
					error: "asset is not an image"
				};
				await copyFile(source, wallpaperPath());
			} else {
				const ext = videoExtForMime(mime);
				if (mime === null || ext === null || !mime.startsWith("video/")) return {
					ok: false,
					error: "asset is not a video"
				};
				const target = videoPathFor(mime);
				await rm(target, { force: true });
				await copyFile(source, target);
				await Promise.all(VIDEO_CANDIDATES.filter((name) => name !== videoFileName(mime)).map((name) => rm(dshHomePath(DATA_DIR, name), { force: true }).catch(() => void 0)));
			}
		}
		return {
			ok: true,
			wallpaperUrl: await wallpaperServeUrl(),
			wallpaperKey: await activeWallpaperKey(),
			videoUrl: kind === "video" ? await videoUrl() : null,
			videoMime: kind === "video" ? profileAssetMime(asset ?? "") : null
		};
	} catch (e) {
		console.error("dsh-any-background: failed to activate a profile background", e);
		return {
			ok: false,
			error: "activate failed"
		};
	}
}
async function handleProfileAssetsPrune(payload) {
	const raw = payload?.keep;
	const keep = new Set(Array.isArray(raw) ? raw.filter((name) => typeof name === "string" && PROFILE_ASSET_RE.test(name)) : []);
	try {
		const names = await readdir(profileAssetsDir()).catch(() => []);
		await Promise.all(names.filter((name) => PROFILE_ASSET_RE.test(name) && !keep.has(name)).map((name) => rm(dshHomePath(DATA_DIR, PROFILE_ASSETS_DIR, name), { force: true }).catch(() => void 0)));
	} catch (e) {
		console.warn("dsh-any-background: profile asset cleanup failed", e);
	}
	return { ok: true };
}
async function handleProfileAssetsRestore(payload) {
	const raw = payload?.assets;
	if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return {
		ok: false,
		error: "invalid profile assets"
	};
	const entries = Object.entries(raw).slice(0, 64);
	let restored = 0;
	await ensureProfileAssetsDir();
	for (const [name, value] of entries) {
		if (!PROFILE_ASSET_RE.test(name) || typeof value !== "string") return {
			ok: false,
			error: "invalid profile asset"
		};
		const match = /^data:(image|video)\/[a-zA-Z0-9.+-]+;base64,([A-Za-z0-9+/=]+)$/.exec(value);
		if (match === null || profileAssetMime(name)?.startsWith(`${match[1]}/`) !== true) return {
			ok: false,
			error: "invalid profile asset data"
		};
		const buf = Buffer.from(match[2], "base64");
		if (buf.length === 0) return {
			ok: false,
			error: "empty profile asset"
		};
		const digest = createHash("sha256").update(buf).digest("hex").slice(0, 32);
		if (name.split(".")[0] !== digest) return {
			ok: false,
			error: "profile asset content does not match its name"
		};
		const target = dshHomePath(DATA_DIR, PROFILE_ASSETS_DIR, name);
		if (await exists(target)) {
			restored++;
			continue;
		}
		const tmp = `${target}.${randomUUID()}.tmp`;
		try {
			await writeFile(tmp, buf);
			await rename(tmp, target);
			restored++;
		} finally {
			await rm(tmp, { force: true }).catch(() => void 0);
		}
	}
	return {
		ok: true,
		restored
	};
}
/** True when the leading bytes are a container the serve route knows how to
*  sniff. The Content-Type only reflects what the server claims; validating the
*  bytes themselves rejects a mislabeled or hostile payload with a clear error
*  instead of persisting a file that renders as a broken image. */
function isImageBytes(buf) {
	if (buf.length >= 4 && buf[0] === 137 && buf[1] === 80 && buf[2] === 78 && buf[3] === 71) return true;
	if (buf.length >= 3 && buf[0] === 255 && buf[1] === 216 && buf[2] === 255) return true;
	if (buf.length >= 6 && buf[0] === 71 && buf[1] === 73 && buf[2] === 70) return true;
	if (buf.length >= 12 && buf[0] === 82 && buf[1] === 73 && buf[2] === 70 && buf[3] === 70 && buf[8] === 87 && buf[9] === 69 && buf[10] === 66 && buf[11] === 80) return true;
	return false;
}
/** Download a wallpaper from a network URL and persist it into the local
*  wallpaper.jpg slot (replacing whatever was stored), so type switches and
*  rotation keep working through the single active slot. The response carries
*  the serve URL, never the bytes. null removes the wallpaper.
*  Returns { ok, wallpaperUrl?, wallpaperKey?, error? }. */
async function writeWallpaperFromUrl(url) {
	if (url === null) {
		const ok = await writeWallpaper(null);
		return {
			ok,
			wallpaperUrl: null,
			error: ok ? void 0 : "remove failed"
		};
	}
	let u;
	try {
		u = new URL(url);
	} catch {
		return {
			ok: false,
			error: "invalid url"
		};
	}
	if (u.protocol !== "http:" && u.protocol !== "https:") return {
		ok: false,
		error: "unsupported scheme"
	};
	let res;
	try {
		const ctl = new AbortController();
		const timer = setTimeout(() => ctl.abort(), WALLPAPER_FETCH_TIMEOUT);
		try {
			res = await fetch(url, {
				redirect: "follow",
				signal: ctl.signal
			});
		} finally {
			clearTimeout(timer);
		}
	} catch (e) {
		return {
			ok: false,
			error: e instanceof Error && e.name === "AbortError" ? "timeout" : "network error"
		};
	}
	if (!res.ok) return {
		ok: false,
		error: `http ${res.status}`
	};
	const ct = res.headers.get("content-type") ?? "";
	if (ct && !/^image\//.test(ct)) return {
		ok: false,
		error: "not an image"
	};
	let buf;
	try {
		const arr = await res.arrayBuffer();
		if (arr.byteLength === 0) return {
			ok: false,
			error: "empty response"
		};
		if (arr.byteLength > WALLPAPER_FETCH_MAX) return {
			ok: false,
			error: "too large"
		};
		buf = Buffer.from(arr);
	} catch {
		return {
			ok: false,
			error: "read failed"
		};
	}
	if (!isImageBytes(buf)) return {
		ok: false,
		error: "not an image"
	};
	await ensureDir();
	try {
		await writeFile(wallpaperPath(), buf);
	} catch (e) {
		console.error("dsh-any-background: failed to write the downloaded wallpaper", e);
		return {
			ok: false,
			error: "write failed"
		};
	}
	return {
		ok: true,
		wallpaperUrl: WALLPAPER_ROUTE,
		wallpaperKey: await activeWallpaperKey()
	};
}
const rotationDir = () => dshHomePath(DATA_DIR, ROTATION_DIR);
async function ensureRotationDir() {
	try {
		await mkdir(rotationDir(), { recursive: true });
	} catch {}
}
function imageExtFor(mime) {
	if (mime === "image/png") return "png";
	if (mime === "image/gif") return "gif";
	if (mime === "image/webp") return "webp";
	return "jpg";
}
/** Accept only an inline base64 image data URL (same fence as writeWallpaper). */
function decodeImageDataUrl(dataUrl) {
	if (typeof dataUrl !== "string") return null;
	const m = /^data:image\/[a-zA-Z0-9.+-]+;base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
	if (!m) return null;
	const buf = Buffer.from(m[1], "base64");
	return buf.length > 0 ? buf : null;
}
/** Persist a thumbnail string only when it is a small inline image data URL. */
function sanitizeThumb(thumb) {
	return typeof thumb === "string" && thumb.startsWith("data:image/") && thumb.length <= MAX_THUMB_BYTES ? thumb : "";
}
async function handleRotationAdd(payload) {
	const buf = decodeImageDataUrl(payload?.dataUrl);
	if (buf === null) return {
		ok: false,
		error: "invalid image"
	};
	const thumb = sanitizeThumb(payload?.thumb);
	await ensureDir();
	await ensureRotationDir();
	if ((await readConfig()).rotation.items.length >= MAX_ROTATION_ITEMS) return {
		ok: false,
		error: "too many items"
	};
	const file = `wp-${Date.now().toString(36)}-${randomUUID().slice(0, 8)}.${imageExtFor(sniffImageMime(buf))}`;
	try {
		await writeFile(dshHomePath(DATA_DIR, ROTATION_DIR, file), buf);
	} catch (e) {
		console.error("dsh-any-background: failed to write a rotation wallpaper", e);
		return {
			ok: false,
			error: "write failed"
		};
	}
	const fresh = await readConfig();
	fresh.rotation.items.push({
		file,
		thumb
	});
	if (!await writeConfig(fresh)) return {
		ok: false,
		error: "config write failed"
	};
	return {
		ok: true,
		index: fresh.rotation.items.length - 1,
		items: fresh.rotation.items
	};
}
async function handleRotationRemove(payload) {
	const idx = payload?.index;
	if (typeof idx !== "number" || !isFinite(idx)) return {
		ok: false,
		error: "invalid index"
	};
	const cfg = await readConfig();
	const i = Math.floor(idx);
	if (i < 0 || i >= cfg.rotation.items.length) return {
		ok: false,
		error: "not found"
	};
	const [removed] = cfg.rotation.items.splice(i, 1);
	cfg.rotation.current = Math.max(0, Math.min(cfg.rotation.current >= i ? cfg.rotation.current - 1 : cfg.rotation.current, Math.max(0, cfg.rotation.items.length - 1)));
	if (removed !== void 0) try {
		await rm(dshHomePath(DATA_DIR, ROTATION_DIR, removed.file), { force: true });
	} catch {}
	if (!await writeConfig(cfg)) return {
		ok: false,
		error: "config write failed"
	};
	return {
		ok: true,
		items: cfg.rotation.items
	};
}
/** Activate a rotation item: copy its bytes over the active wallpaper slot and
*  return the serve URL so the client applies it live (bytes never round-trip
*  through the RPC response). */
async function handleRotationSet(payload) {
	const idx = payload?.index;
	if (typeof idx !== "number" || !isFinite(idx)) return {
		ok: false,
		error: "invalid index"
	};
	const cfg = await readConfig();
	const i = Math.floor(idx);
	const item = cfg.rotation.items[i];
	if (item === void 0) return {
		ok: false,
		error: "not found"
	};
	try {
		await copyFile(dshHomePath(DATA_DIR, ROTATION_DIR, item.file), wallpaperPath());
	} catch (e) {
		console.error("dsh-any-background: failed to activate a rotation wallpaper", e);
		return {
			ok: false,
			error: typeof e === "object" && e !== null && e.code === "ENOENT" ? "file missing" : "write failed"
		};
	}
	try {
		const fresh = await readConfig();
		if (fresh.rotation.items[i] !== void 0) {
			if (!await writeConfig({
				...fresh,
				rotation: {
					...fresh.rotation,
					current: i,
					lastRotate: fresh.rotation.lastRotate ?? (/* @__PURE__ */ new Date()).toISOString()
				}
			})) console.warn("dsh-any-background: rotation cursor did not persist (the client save will catch up)");
		}
	} catch {}
	return {
		ok: true,
		wallpaperUrl: WALLPAPER_ROUTE,
		wallpaperKey: await activeWallpaperKey()
	};
}
/** Replace the whole rotation pool from an imported theme (v3 export): each
*  entry's bytes are written under the name the exported config's metadata
*  already points at, files the imported pool does not reference are dropped,
*  and the config's item list is rebuilt. Wholesale replacement matches import
*  semantics — the rotation state lands exactly as it left the source machine
*  (a v2 export could not carry pool bytes, so its entries pointed at files
*  that never travelled and every activation failed with 'file missing'). */
async function handleRotationRestore(payload) {
	const raw = payload?.items;
	if (!Array.isArray(raw)) return {
		ok: false,
		error: "invalid payload"
	};
	const entries = [];
	for (const it of raw.slice(0, MAX_ROTATION_ITEMS)) {
		const e = it ?? {};
		const file = safeRotationFile(e.file);
		if (file === null) return {
			ok: false,
			error: "invalid file name"
		};
		if (entries.some((x) => x.file === file)) continue;
		const buf = decodeImageDataUrl(e.dataUrl);
		if (buf === null) return {
			ok: false,
			error: "invalid image"
		};
		entries.push({
			file,
			thumb: sanitizeThumb(e.thumb),
			buf
		});
	}
	await ensureDir();
	await ensureRotationDir();
	if (await exists(rotationDir())) {
		for (const name of await readdir(rotationDir())) if (!entries.some((x) => x.file === name)) await rm(dshHomePath(DATA_DIR, ROTATION_DIR, name), { force: true });
	}
	try {
		for (const e of entries) await writeFile(dshHomePath(DATA_DIR, ROTATION_DIR, e.file), e.buf);
	} catch (err) {
		console.error("dsh-any-background: failed to restore the rotation pool", err);
		return {
			ok: false,
			error: "write failed"
		};
	}
	const items = entries.map((e) => ({
		file: e.file,
		thumb: e.thumb
	}));
	const fresh = await readConfig();
	if (!await writeConfig({
		...fresh,
		rotation: {
			...fresh.rotation,
			current: Math.min(fresh.rotation.current, Math.max(0, items.length - 1)),
			items
		}
	})) return {
		ok: false,
		error: "config write failed"
	};
	return {
		ok: true,
		items
	};
}
async function videoUrl() {
	return await findVideoFile() ? VIDEO_ROUTE : null;
}
/** Guess a video MIME from the URL's path extension (fallback for servers that
*  send no precise Content-Type). */
function videoMimeFromUrl(u) {
	const p = u.pathname.toLowerCase();
	if (/\.(mp4|m4v)$/.test(p)) return "video/mp4";
	if (/\.webm$/.test(p)) return "video/webm";
	if (/\.(ogg|ogv)$/.test(p)) return "video/ogg";
	if (/\.(mov|qt)$/.test(p)) return "video/quicktime";
	if (/\.(mkv|mk3d|mka)$/.test(p)) return "video/x-matroska";
	return null;
}
/** Download a background video from a network URL and store it in the video
*  slot (streamed to a temp file — never buffered whole), then record the MIME
*  in the config so findVideoFile/serve resolve immediately. */
async function writeVideoFromUrl(url) {
	if (url === null) return {
		ok: false,
		error: "invalid url"
	};
	let u;
	try {
		u = new URL(url);
	} catch {
		return {
			ok: false,
			error: "invalid url"
		};
	}
	if (u.protocol !== "http:" && u.protocol !== "https:") return {
		ok: false,
		error: "unsupported scheme"
	};
	let res;
	try {
		const ctl = new AbortController();
		const timer = setTimeout(() => ctl.abort(), VIDEO_FETCH_TIMEOUT);
		try {
			res = await fetch(url, {
				redirect: "follow",
				signal: ctl.signal
			});
		} finally {
			clearTimeout(timer);
		}
	} catch (e) {
		return {
			ok: false,
			error: e instanceof Error && e.name === "AbortError" ? "timeout" : "network error"
		};
	}
	if (!res.ok) return {
		ok: false,
		error: `http ${res.status}`
	};
	let mime = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
	if (mime === "" || mime === "application/octet-stream" || mime === "binary/octet-stream") mime = videoMimeFromUrl(u) ?? "video/mp4";
	if (!mime.startsWith("video/")) return {
		ok: false,
		error: "not a video"
	};
	const declared = Number(res.headers.get("content-length") ?? "");
	if (Number.isFinite(declared) && declared > VIDEO_FETCH_MAX) return {
		ok: false,
		error: "too large"
	};
	await ensureDir();
	const tmp = dshHomePath(DATA_DIR, VIDEO_DOWNLOAD_TMP);
	const target = videoPathFor(mime);
	try {
		if (res.body === null) return {
			ok: false,
			error: "empty response"
		};
		const out = createWriteStream(tmp);
		let received = 0;
		let failed = false;
		const nodeStream = Readable.fromWeb(res.body);
		let idle = null;
		const clearIdle = () => {
			if (idle !== null) {
				clearTimeout(idle);
				idle = null;
			}
		};
		const pokeIdle = () => {
			clearIdle();
			idle = setTimeout(() => {
				nodeStream.destroy();
				fail();
			}, VIDEO_FETCH_IDLE_TIMEOUT);
		};
		const fail = () => {
			if (failed) return;
			failed = true;
			clearIdle();
			out.destroy();
			rmWhenClosed(out, tmp);
		};
		nodeStream.on("data", (chunk) => {
			pokeIdle();
			received += chunk.byteLength;
			if (received > VIDEO_FETCH_MAX) {
				nodeStream.destroy();
				fail();
			}
		});
		nodeStream.on("end", clearIdle);
		nodeStream.on("aborted", fail);
		nodeStream.on("error", fail);
		out.on("error", fail);
		pokeIdle();
		await new Promise((resolve, reject) => {
			nodeStream.pipe(out);
			out.on("finish", () => resolve());
			out.on("close", () => {
				if (failed) reject(/* @__PURE__ */ new Error("download failed"));
			});
			nodeStream.on("error", () => reject(/* @__PURE__ */ new Error("download failed")));
		});
		if (failed) return {
			ok: false,
			error: "read failed"
		};
		for (const name of VIDEO_CANDIDATES) {
			const p = dshHomePath(DATA_DIR, name);
			if (p !== target) await rm(p, { force: true });
		}
		await rm(target, { force: true });
		await rename(tmp, target);
		const cfg = await readConfig();
		if (cfg.videoMime !== mime) {
			cfg.videoMime = mime;
			await writeConfig(cfg);
		}
		return {
			ok: true,
			mime
		};
	} catch (e) {
		console.error("dsh-any-background: failed to download the background video", e);
		rm(tmp, { force: true });
		return {
			ok: false,
			error: e instanceof Error && e.message === "download failed" ? "read failed" : "write failed"
		};
	}
}
/** Persist a video from a data URL (null removes every variant); only used
*  for removal and small legacy/import payloads. */
async function writeVideo(dataUrl) {
	await ensureDir();
	try {
		if (dataUrl === null) {
			for (const name of VIDEO_CANDIDATES) await rm(dshHomePath(DATA_DIR, name), { force: true });
			return true;
		}
		const m = /^data:(video\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
		if (!m) return false;
		const target = videoPathFor(m[1]);
		for (const name of VIDEO_CANDIDATES) {
			const p = dshHomePath(DATA_DIR, name);
			if (p !== target) await rm(p, { force: true });
		}
		await writeFile(target, Buffer.from(m[2], "base64"));
		return true;
	} catch (e) {
		console.error("dsh-any-background: failed to write the background video", e);
		return false;
	}
}
/** Drop a partial upload's temp file once its sink is really closed. Windows
*  refuses to unlink a file that still has an open handle, so removing it in the
*  same tick as `out.destroy()` silently fails and leaves the aborted transfer
*  on disk (up to the full limit) until some later upload overwrites it. */
function rmWhenClosed(out, tmp) {
	const drop = () => {
		rm(tmp, { force: true });
	};
	if (out.closed === true) drop();
	else out.once("close", drop);
}
/** Reject an oversized upload with a real status and tear the transfer down.
*  The bare req.destroy()+fail() path left the client holding a network error
*  with no way to tell "too large" from "connection died". The body is machine
*  readable (`error` + the enforced `limit`) so the panel can phrase the
*  refusal in the user's own language, with `message` kept for logs. */
function rejectOversizedUpload(req, res, fail, limit) {
	try {
		res.writeHead(413, { "Content-Type": "application/json" });
		res.end(JSON.stringify({
			ok: false,
			error: "too large",
			limit,
			message: `too large (limit ${limit})`
		}));
	} catch {}
	fail();
	try {
		req.destroy();
	} catch {}
}
/** Stream the stored video: correct MIME, no caching, Range answers so the
*  browser can seek (snapshot capture does). */
async function serveVideo(req, res) {
	if (req.method !== "GET" && req.method !== "HEAD") {
		res.writeHead(405, { "Content-Type": "application/json" });
		res.end(JSON.stringify({
			ok: false,
			error: "video route only serves GET/HEAD; uploads need the plugin upload route — restart the web server to load it"
		}));
		return;
	}
	try {
		const found = await findVideoFile();
		if (found === null) {
			res.writeHead(404);
			res.end("no background video stored");
			return;
		}
		const st = await stat(found.path);
		const baseHeaders = {
			"Content-Type": found.mime ?? "application/octet-stream",
			"Accept-Ranges": "bytes",
			"Cache-Control": "no-store"
		};
		const range = typeof req.headers.range === "string" ? req.headers.range.trim() : "";
		const m = /^bytes=(\d*)-(\d*)$/.exec(range);
		if (m !== null && (m[1] !== "" || m[2] !== "")) {
			let start;
			let end;
			if (m[1] === "") {
				const suffix = parseInt(m[2], 10);
				start = Math.max(0, st.size - suffix);
				end = st.size - 1;
			} else {
				start = parseInt(m[1], 10);
				end = m[2] !== "" ? Math.min(parseInt(m[2], 10), st.size - 1) : st.size - 1;
			}
			if (start >= st.size || start > end) {
				res.writeHead(416, { "Content-Range": `bytes */${st.size}` });
				res.end();
				return;
			}
			res.writeHead(206, {
				...baseHeaders,
				"Content-Range": `bytes ${start}-${end}/${st.size}`,
				"Content-Length": end - start + 1
			});
			if (req.method === "HEAD") {
				res.end();
				return;
			}
			createReadStream(found.path, {
				start,
				end
			}).pipe(res);
			return;
		}
		res.writeHead(200, {
			...baseHeaders,
			"Content-Length": st.size
		});
		if (req.method === "HEAD") {
			res.end();
			return;
		}
		createReadStream(found.path).pipe(res);
	} catch (e) {
		console.error("dsh-any-background: failed to serve the background video", e);
		try {
			res.writeHead(500);
			res.end();
		} catch {}
	}
}
/** Accept a raw video upload (POST): pipe the body into a temp file, then
*  rename it into the MIME-derived slot. Aborted transfers clean up. */
async function handleVideoUpload(req, res) {
	if (req.method !== "POST") {
		res.writeHead(405);
		res.end();
		return;
	}
	const mime = (typeof req.headers["content-type"] === "string" ? req.headers["content-type"] : "").split(";")[0].trim();
	if (!mime.startsWith("video/")) {
		req.resume();
		res.writeHead(415, { "Content-Type": "application/json" });
		res.end(JSON.stringify({
			ok: false,
			error: "unsupported media type, expected video/*"
		}));
		return;
	}
	try {
		await ensureDir();
		const tmp = dshHomePath(DATA_DIR, VIDEO_UPLOAD_TMP);
		const target = videoPathFor(mime);
		const out = createWriteStream(tmp);
		let received = 0;
		let failed = false;
		const fail = () => {
			if (failed) return;
			failed = true;
			out.destroy();
			rmWhenClosed(out, tmp);
		};
		req.on("aborted", fail);
		req.on("error", fail);
		req.on("data", (chunk) => {
			if (failed) return;
			received += chunk.byteLength;
			if (received > VIDEO_UPLOAD_MAX) rejectOversizedUpload(req, res, fail, "2 GB");
		});
		out.on("error", () => {
			fail();
			try {
				res.writeHead(500);
				res.end();
			} catch {}
		});
		req.pipe(out);
		out.on("finish", async () => {
			if (failed) return;
			try {
				for (const name of VIDEO_CANDIDATES) {
					const p = dshHomePath(DATA_DIR, name);
					if (p !== target) await rm(p, { force: true });
				}
				await rm(target, { force: true });
				await rename(tmp, target);
				const cfg = await readConfig();
				if (cfg.videoMime !== mime) {
					cfg.videoMime = mime;
					await writeConfig(cfg);
				}
				res.writeHead(200, { "Content-Type": "application/json" });
				res.end(JSON.stringify({ ok: true }));
			} catch (e) {
				console.error("dsh-any-background: failed to finalize the uploaded video", e);
				rm(tmp, { force: true });
				try {
					res.writeHead(500);
					res.end();
				} catch {}
			}
		});
	} catch (e) {
		console.error("dsh-any-background: failed to accept the video upload", e);
		try {
			res.writeHead(500);
			res.end();
		} catch {}
	}
}
/** Stream the stored wallpaper: sniffed MIME, no caching (uploads and rotation
*  replace the file in place). */
async function serveWallpaper(req, res) {
	if (req.method !== "GET" && req.method !== "HEAD") {
		res.writeHead(405, { "Content-Type": "application/json" });
		res.end(JSON.stringify({
			ok: false,
			error: "wallpaper route only serves GET/HEAD"
		}));
		return;
	}
	try {
		const st = await stat(wallpaperPath());
		if (st.size === 0) {
			res.writeHead(404);
			res.end();
			return;
		}
		const head = await readHead(wallpaperPath(), 16);
		if (head === null) {
			res.writeHead(404);
			res.end("no wallpaper stored");
			return;
		}
		const mime = sniffImageMime(head);
		res.writeHead(200, {
			"Content-Type": mime,
			"Content-Length": st.size,
			"Cache-Control": "no-store"
		});
		if (req.method === "HEAD") {
			res.end();
			return;
		}
		createReadStream(wallpaperPath()).pipe(res);
	} catch {
		res.writeHead(404);
		res.end("no wallpaper stored");
	}
}
/** Accept a raw wallpaper upload (POST): pipe the body straight into the
*  wallpaper slot — no base64 inflation, original pixels preserved. */
async function handleWallpaperUpload(req, res) {
	if (req.method !== "POST") {
		res.writeHead(405);
		res.end();
		return;
	}
	if (!(typeof req.headers["content-type"] === "string" ? req.headers["content-type"] : "").split(";")[0].trim().startsWith("image/")) {
		req.resume();
		res.writeHead(415, { "Content-Type": "application/json" });
		res.end(JSON.stringify({
			ok: false,
			error: "unsupported media type, expected image/*"
		}));
		return;
	}
	try {
		await ensureDir();
		const tmp = dshHomePath(DATA_DIR, UPLOAD_TMP);
		const out = createWriteStream(tmp);
		let received = 0;
		let failed = false;
		const fail = () => {
			if (failed) return;
			failed = true;
			out.destroy();
			rmWhenClosed(out, tmp);
		};
		req.on("aborted", fail);
		req.on("error", fail);
		out.on("error", () => {
			fail();
			try {
				res.writeHead(500);
				res.end();
			} catch {}
		});
		req.on("data", (chunk) => {
			if (failed) return;
			received += chunk.byteLength;
			if (received > WALLPAPER_UPLOAD_MAX) rejectOversizedUpload(req, res, fail, "100 MB");
		});
		req.pipe(out);
		out.on("finish", async () => {
			if (failed) return;
			try {
				if (received === 0) {
					fail();
					res.writeHead(400, { "Content-Type": "application/json" });
					res.end(JSON.stringify({
						ok: false,
						error: "empty upload"
					}));
					return;
				}
				const head = await readHead(tmp, 12);
				if (head === null || !isImageBytes(head)) {
					await rm(tmp, { force: true });
					res.writeHead(415, { "Content-Type": "application/json" });
					res.end(JSON.stringify({
						ok: false,
						error: "not an image"
					}));
					return;
				}
				await rm(wallpaperPath(), { force: true });
				await rename(tmp, wallpaperPath());
				res.writeHead(200, { "Content-Type": "application/json" });
				res.end(JSON.stringify({
					ok: true,
					wallpaperUrl: WALLPAPER_ROUTE,
					wallpaperKey: await activeWallpaperKey()
				}));
			} catch (e) {
				console.error("dsh-any-background: failed to finalize the wallpaper upload", e);
				rm(tmp, { force: true });
				try {
					res.writeHead(500);
					res.end();
				} catch {}
			}
		});
	} catch (e) {
		console.error("dsh-any-background: failed to accept the wallpaper upload", e);
		try {
			res.writeHead(500);
			res.end();
		} catch {}
	}
}
/** Serve one rotation-pool image by its `?f=<name>` query. The name goes
*  through the same pattern fence the config sanitizer uses (bare file name
*  with a known image extension), so there is no path traversal; unfenced like
*  the other image serve routes (an <img> fetch carries no auth headers). */
async function serveRotationFile(req, res) {
	if (req.method !== "GET" && req.method !== "HEAD") {
		res.writeHead(405);
		res.end();
		return;
	}
	let name = null;
	try {
		name = safeRotationFile(new URL(req.url ?? "/", "http://localhost").searchParams.get("f"));
	} catch {
		name = null;
	}
	if (name === null) {
		res.writeHead(400);
		res.end("invalid file name");
		return;
	}
	try {
		const p = dshHomePath(DATA_DIR, ROTATION_DIR, name);
		const st = await stat(p);
		const head = await readHead(p, 12);
		if (head === null) throw new Error("unreadable");
		res.writeHead(200, {
			"Content-Type": sniffImageMime(head),
			"Content-Length": st.size,
			"Cache-Control": "no-store"
		});
		if (req.method === "HEAD") {
			res.end();
			return;
		}
		createReadStream(p).pipe(res);
	} catch {
		res.writeHead(404);
		res.end("no such rotation image");
	}
}
/** Serve a captured profile asset for portable theme export. Names are
*  content-addressed and fenced to the same bare-file shape as stored config. */
async function serveProfileAsset(req, res) {
	if (req.method !== "GET" && req.method !== "HEAD") {
		res.writeHead(405);
		res.end();
		return;
	}
	let name = null;
	try {
		const raw = new URL(req.url ?? "/", "http://localhost").searchParams.get("f");
		name = typeof raw === "string" && PROFILE_ASSET_RE.test(raw) ? raw : null;
	} catch {
		name = null;
	}
	if (name === null) {
		res.writeHead(400);
		res.end("invalid file name");
		return;
	}
	const mime = profileAssetMime(name);
	if (mime === null) {
		res.writeHead(400);
		res.end("invalid media type");
		return;
	}
	try {
		const path = dshHomePath(DATA_DIR, PROFILE_ASSETS_DIR, name);
		const st = await stat(path);
		res.writeHead(200, {
			"Content-Type": mime,
			"Content-Length": st.size,
			"Cache-Control": "private, max-age=31536000, immutable"
		});
		if (req.method === "HEAD") {
			res.end();
			return;
		}
		createReadStream(path).pipe(res);
	} catch {
		res.writeHead(404);
		res.end("no such profile asset");
	}
}
/** Stream the stored custom font: sniffed MIME, no caching (uploads replace
*  the file in place). Fonts need no Range support — the browser fetches once. */
async function serveFont(req, res) {
	if (req.method !== "GET" && req.method !== "HEAD") {
		res.writeHead(405, { "Content-Type": "application/json" });
		res.end(JSON.stringify({
			ok: false,
			error: "font route only serves GET/HEAD"
		}));
		return;
	}
	try {
		const found = await findFontFile();
		if (found === null) {
			res.writeHead(404);
			res.end("no custom font stored");
			return;
		}
		const st = await stat(found.path);
		res.writeHead(200, {
			"Content-Type": found.mime,
			"Content-Length": st.size,
			"Cache-Control": "no-store"
		});
		if (req.method === "HEAD") {
			res.end();
			return;
		}
		createReadStream(found.path).pipe(res);
	} catch (e) {
		console.error("dsh-any-background: failed to serve the custom font", e);
		try {
			res.writeHead(500);
			res.end();
		} catch {}
	}
}
/** Accept a raw font upload (POST): pipe the body into a temp file, sniff the
*  container format from its magic bytes (rejecting anything that is not a
*  recognizable font), then rename it into the format-derived slot and record
*  the MIME in the config so serve/find resolve immediately. */
async function handleFontUpload(req, res) {
	if (req.method !== "POST") {
		res.writeHead(405);
		res.end();
		return;
	}
	try {
		await ensureDir();
		const tmp = dshHomePath(DATA_DIR, FONT_UPLOAD_TMP);
		const out = createWriteStream(tmp);
		let received = 0;
		let failed = false;
		const fail = () => {
			if (failed) return;
			failed = true;
			out.destroy();
			rmWhenClosed(out, tmp);
		};
		req.on("aborted", fail);
		req.on("error", fail);
		out.on("error", () => {
			fail();
			try {
				res.writeHead(500);
				res.end();
			} catch {}
		});
		req.on("data", (chunk) => {
			if (failed) return;
			received += chunk.byteLength;
			if (received > FONT_UPLOAD_MAX) rejectOversizedUpload(req, res, fail, "100 MB");
		});
		req.pipe(out);
		out.on("finish", async () => {
			if (failed) return;
			try {
				if (received === 0) {
					fail();
					res.writeHead(400, { "Content-Type": "application/json" });
					res.end(JSON.stringify({
						ok: false,
						error: "empty upload"
					}));
					return;
				}
				const mime = sniffFontMime(await new Promise((resolve, reject) => {
					const chunks = [];
					const s = createReadStream(tmp, {
						start: 0,
						end: 15
					});
					s.on("data", (c) => chunks.push(c));
					s.on("end", () => resolve(Buffer.concat(chunks)));
					s.on("error", reject);
				}));
				if (mime === null) {
					fail();
					res.writeHead(415, { "Content-Type": "application/json" });
					res.end(JSON.stringify({
						ok: false,
						error: "not a font (expected ttf/otf/woff/woff2)"
					}));
					return;
				}
				const target = fontPathFor(mime);
				for (const name of FONT_CANDIDATES) {
					const p = dshHomePath(DATA_DIR, name);
					if (p !== target) await rm(p, { force: true });
				}
				await rm(target, { force: true });
				await rename(tmp, target);
				const cfg = await readConfig();
				if (cfg.fontMime !== mime) {
					cfg.fontMime = mime;
					await writeConfig(cfg);
				}
				res.writeHead(200, { "Content-Type": "application/json" });
				res.end(JSON.stringify({
					ok: true,
					fontUrl: FONT_ROUTE,
					mime
				}));
			} catch (e) {
				console.error("dsh-any-background: failed to finalize the font upload", e);
				rm(tmp, { force: true });
				try {
					res.writeHead(500);
					res.end();
				} catch {}
			}
		});
	} catch (e) {
		console.error("dsh-any-background: failed to accept the font upload", e);
		try {
			res.writeHead(500);
			res.end();
		} catch {}
	}
}
/** Remove every stored font variant and clear the recorded MIME. */
async function removeFontFile() {
	try {
		for (const name of FONT_CANDIDATES) await rm(dshHomePath(DATA_DIR, name), { force: true });
		await rm(dshHomePath(DATA_DIR, FONT_UPLOAD_TMP), { force: true });
		const cfg = await readConfig();
		if (cfg.fontMime !== null) {
			cfg.fontMime = null;
			await writeConfig(cfg);
		}
		return true;
	} catch (e) {
		console.error("dsh-any-background: failed to remove the custom font", e);
		return false;
	}
}
const NS = "dshAnyBackground";
const RPC_CHANNEL = "/dsh-any-background";
const RPC_BODY_MAX = 314572800;
/** Advance the rotation pool when its cadence is due: pick the next item,
*  copy it over the active wallpaper slot, and persist the rotation state.
*  Runs inside `read` so a reload restores the NEW wallpaper directly — the
*  old one never reaches the screen. The client's maybeRotate stays as a
*  fallback and skips when this already advanced (the `rotated` flag).
*  The due/next math is the SHARED implementation (`src/shared/rotation.ts`)
*  so both halves can never disagree on a day/week boundary. */
async function advanceRotationIfDue() {
	const rot = (await readConfig()).rotation;
	if (!rotationDue(rot)) return false;
	const now = /* @__PURE__ */ new Date();
	const idx = pickNextRotationIndex(rot);
	const item = rot.items[idx];
	if (item === void 0) return false;
	try {
		await copyFile(dshHomePath(DATA_DIR, ROTATION_DIR, item.file), wallpaperPath());
	} catch (e) {
		console.error("dsh-any-background: failed to advance the rotation pool", e);
		return false;
	}
	if (!await writeConfig({
		...await readConfig(),
		rotation: {
			...rot,
			current: idx,
			lastRotate: now.toISOString()
		}
	})) return false;
	return true;
}
/** Dispatch one decoded RPC method to the matching persistence routine and
*  return the wire `result` half of the server-response envelope. */
async function handleRpcMethod(endpoint, payload, hostInfo) {
	const method = endpoint.slice(`${NS}/`.length);
	try {
		switch (method) {
			case "read": {
				const rotated = await advanceRotationIfDue();
				const config = await readConfig();
				const firstRun = !await exists(configPath());
				const [wpServeUrl, wpKey, vidServeUrl, fntServeUrl, host] = await Promise.all([
					wallpaperServeUrl(),
					activeWallpaperKey(),
					videoUrl(),
					fontUrl(),
					hostInfo
				]);
				return {
					ok: true,
					value: {
						config,
						wallpaperUrl: wpServeUrl,
						wallpaperKey: wpKey,
						videoUrl: vidServeUrl,
						fontUrl: fntServeUrl,
						rotated,
						firstRun,
						host
					}
				};
			}
			case "writeConfig": return {
				ok: true,
				value: await writeConfig(payload?.config ?? {})
			};
			case "setWallpaper": return {
				ok: true,
				value: await writeWallpaper(payload?.dataUrl ?? null)
			};
			case "setVideo": return {
				ok: true,
				value: await writeVideo(payload?.dataUrl ?? null)
			};
			case "setWallpaperUrl": return {
				ok: true,
				value: await writeWallpaperFromUrl(payload?.url ?? null)
			};
			case "setVideoUrl": return {
				ok: true,
				value: await writeVideoFromUrl(payload?.url ?? null)
			};
			case "rotationAdd": return {
				ok: true,
				value: await handleRotationAdd(payload)
			};
			case "rotationRemove": return {
				ok: true,
				value: await handleRotationRemove(payload)
			};
			case "rotationSet": return {
				ok: true,
				value: await handleRotationSet(payload)
			};
			case "rotationRestore": return {
				ok: true,
				value: await handleRotationRestore(payload)
			};
			case "profileCapture": return {
				ok: true,
				value: await handleProfileCapture(payload)
			};
			case "profileActivate": return {
				ok: true,
				value: await handleProfileActivate(payload)
			};
			case "profileAssetsPrune": return {
				ok: true,
				value: await handleProfileAssetsPrune(payload)
			};
			case "profileAssetsRestore": return {
				ok: true,
				value: await handleProfileAssetsRestore(payload)
			};
			case "removeFont": return {
				ok: true,
				value: await removeFontFile()
			};
			default: return {
				ok: false,
				error: {
					code: "dsh-any-background/bad-request",
					message: `unknown endpoint ${endpoint}`,
					details: { issues: [] }
				}
			};
		}
	} catch (e) {
		return {
			ok: false,
			error: {
				code: "dsh-any-background/internal",
				message: e instanceof Error ? e.message : String(e),
				details: {}
			}
		};
	}
}
const KEEP_CORRUPT_ARCHIVES = 3;
const ORPHAN_GRACE_MS = 6e5;
async function sweepDataDir() {
	try {
		const entries = await readdir(dataDir());
		for (const name of entries) if (name === UPLOAD_TMP || name === VIDEO_UPLOAD_TMP || name === FONT_UPLOAD_TMP || name === VIDEO_DOWNLOAD_TMP) await rm(dshHomePath(DATA_DIR, name), { force: true });
		const corrupts = [];
		for (const name of entries) {
			if (!/^theme-config\.json\.corrupt-\d+$/.test(name)) continue;
			try {
				const st = await stat(dshHomePath(DATA_DIR, name));
				corrupts.push({
					name,
					mtime: st.mtimeMs
				});
			} catch {}
		}
		corrupts.sort((a, b) => b.mtime - a.mtime);
		for (const c of corrupts.slice(KEEP_CORRUPT_ARCHIVES)) await rm(dshHomePath(DATA_DIR, c.name), { force: true });
		if (await exists(rotationDir())) {
			const referenced = new Set((await readConfig()).rotation.items.map((it) => it.file));
			const now = Date.now();
			for (const name of await readdir(rotationDir())) {
				if (referenced.has(name)) continue;
				const p = dshHomePath(DATA_DIR, ROTATION_DIR, name);
				try {
					if (now - (await stat(p)).mtimeMs < ORPHAN_GRACE_MS) continue;
				} catch {
					continue;
				}
				await rm(p, { force: true });
			}
		}
	} catch {}
}
function apply(ctx) {
	sweepDataDir();
	const hostInfo = resolveHostInfo((typeof ctx.get === "function" ? ctx.get("profileContext") : ctx.profileContext)?.installAnchor).catch((e) => {
		console.warn("dsh-any-background: host release detection failed, falling back to DOM probing", e);
		return UNKNOWN_HOST_INFO;
	});
	ctx.inject(["connection", "webServer"], (webCtx) => {
		const nonOwnerRejection = (peer) => {
			if (peer === null || typeof peer !== "object") return void 0;
			const principal = peer.principal;
			if (principal === null || typeof principal !== "object") return void 0;
			return principal.kind === "owner" ? void 0 : 403;
		};
		const requestRejection = (req, peer) => {
			if (peer !== void 0) return nonOwnerRejection(peer);
			if (typeof webCtx.connection.requestRejection === "function") return webCtx.connection.requestRejection(req);
			if (typeof webCtx.connection.admit === "function") {
				const admission = webCtx.connection.admit(req);
				if ("rejection" in admission) return admission.rejection;
				return nonOwnerRejection(admission.peer);
			}
		};
		webCtx.effect(() => webCtx.webServer.register({
			kind: "prefix",
			path: RPC_CHANNEL,
			auth: "required",
			handler: async (req, res, peer) => {
				const rejection = requestRejection(req, peer);
				if (rejection !== void 0) {
					res.writeHead(rejection);
					res.end(rejection === 401 ? "unauthorized" : "forbidden");
					return;
				}
				if (req.method !== "POST") {
					res.writeHead(405, { "Content-Type": "application/json" });
					res.end(JSON.stringify({
						ok: false,
						error: {
							code: "dsh-any-background/bad-request",
							message: "expected POST",
							details: {}
						}
					}));
					return;
				}
				const declaredLen = Number(req.headers["content-length"] ?? "");
				if (Number.isFinite(declaredLen) && declaredLen > RPC_BODY_MAX) {
					res.writeHead(413, {
						"Content-Type": "application/json",
						connection: "close"
					});
					res.end(JSON.stringify({
						ok: false,
						error: {
							code: "dsh-any-background/too-large",
							message: `body exceeds ${RPC_BODY_MAX} bytes; uploads must use the binary routes`,
							details: {}
						}
					}));
					return;
				}
				const pathname = new URL(req.url ?? "/", "http://dsh.internal").pathname;
				const endpoint = pathname.startsWith(`${RPC_CHANNEL}/`) ? pathname.slice(20) : void 0;
				if (endpoint === void 0 || endpoint.length === 0) {
					res.writeHead(404);
					res.end();
					return;
				}
				const chunks = [];
				let received = 0;
				for await (const chunk of req) {
					const buf = chunk;
					received += buf.byteLength;
					if (received > RPC_BODY_MAX) {
						res.writeHead(413, { connection: "close" });
						res.end();
						req.destroy();
						return;
					}
					chunks.push(buf);
				}
				let env;
				try {
					env = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
				} catch {
					res.writeHead(400, { "Content-Type": "application/json" });
					res.end(JSON.stringify({
						ok: false,
						error: {
							code: "dsh-any-background/bad-request",
							message: "body is not JSON",
							details: {}
						}
					}));
					return;
				}
				if (env === null || typeof env !== "object" || env.type !== "client-request" || typeof env.rpcId !== "string" || typeof env.method !== "string") {
					res.writeHead(400, { "Content-Type": "application/json" });
					res.end(JSON.stringify({
						ok: false,
						error: {
							code: "dsh-any-background/bad-request",
							message: "invalid client-request envelope",
							details: {}
						}
					}));
					return;
				}
				if (env.method !== endpoint) {
					res.writeHead(200, { "Content-Type": "application/json" });
					res.end(JSON.stringify({
						type: "server-response",
						rpcId: env.rpcId,
						result: {
							ok: false,
							error: {
								code: "dsh-any-background/bad-request",
								message: `method ${env.method} does not match endpoint ${endpoint}`,
								details: { issues: [] }
							}
						}
					}));
					return;
				}
				const result = await handleRpcMethod(endpoint, env.payload, hostInfo);
				res.writeHead(200, { "Content-Type": "application/json" });
				res.end(JSON.stringify({
					type: "server-response",
					rpcId: env.rpcId,
					result
				}));
			}
		}), "dsh-any-background: rpc channel");
		const fenceUpload = (handler) => (req, res, peer) => {
			const rejection = requestRejection(req, peer);
			if (rejection !== void 0) {
				res.writeHead(rejection);
				res.end(rejection === 401 ? "unauthorized" : "forbidden");
				return;
			}
			handler(req, res);
		};
		webCtx.effect(() => webCtx.webServer.register({
			kind: "prefix",
			path: VIDEO_ROUTE,
			auth: "anonymous",
			handler: serveVideo
		}), "dsh-any-background: video route");
		webCtx.effect(() => webCtx.webServer.register({
			kind: "exact",
			path: UPLOAD_ROUTE,
			auth: "required",
			handler: fenceUpload(handleVideoUpload)
		}), "dsh-any-background: upload route");
		webCtx.effect(() => webCtx.webServer.register({
			kind: "prefix",
			path: WALLPAPER_ROUTE,
			auth: "anonymous",
			handler: serveWallpaper
		}), "dsh-any-background: wallpaper route");
		webCtx.effect(() => webCtx.webServer.register({
			kind: "exact",
			path: WALLPAPER_UPLOAD_ROUTE,
			auth: "required",
			handler: fenceUpload(handleWallpaperUpload)
		}), "dsh-any-background: wallpaper upload route");
		webCtx.effect(() => webCtx.webServer.register({
			kind: "prefix",
			path: ROTATION_FILE_ROUTE,
			auth: "anonymous",
			handler: serveRotationFile
		}), "dsh-any-background: rotation file route");
		webCtx.effect(() => webCtx.webServer.register({
			kind: "prefix",
			path: PROFILE_ASSET_ROUTE,
			auth: "anonymous",
			handler: serveProfileAsset
		}), "dsh-any-background: profile asset route");
		webCtx.effect(() => webCtx.webServer.register({
			kind: "prefix",
			path: FONT_ROUTE,
			auth: "anonymous",
			handler: serveFont
		}), "dsh-any-background: font route");
		webCtx.effect(() => webCtx.webServer.register({
			kind: "exact",
			path: FONT_UPLOAD_ROUTE,
			auth: "required",
			handler: fenceUpload(handleFontUpload)
		}), "dsh-any-background: font upload route");
	});
}
//#endregion
export { DEFAULT_CONFIG, apply, inject, name };

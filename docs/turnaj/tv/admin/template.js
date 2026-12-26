// Tournament template files (JSON). Format is described in tournament_templates/SPEC.md –
// keep the two in sync.

export const FORMAT = 'smelo-tournament';
export const VERSION = 1;

const CONFIG_FIELDS = {
    buyInAmount: { int: true, min: 1 },
    startingStack: { int: true, min: 1 },
    bonusAmount: { int: true, min: 0 },
    bountyAmount: { int: true, min: 0 },
    addonAmount: { int: true, min: 0 },
    addonChips: { int: true, min: 0 },
    organizerFee: { int: true, min: 0 },
    levelDuration: { int: true, min: 1 },
    anteMult: { min: 0 },
    startTime: { time: true },
    waitingMessage: { text: true }
};

const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const isInt = (v, min) => Number.isInteger(v) && v >= min;
const isText = v => typeof v === 'string' && v.trim() !== '';

// Returns { template, errors }; each error is { key, params } for i18n.t().
// currentLevels = level count to check breaks against when the file has no blinds.
export function parseTemplate(text, currentLevels) {
    const errors = [];
    const err = (key, params) => errors.push({ key: 'tpl.err.' + key, params });
    const checkKeys = (obj, allowed, path) => {
        Object.keys(obj).forEach(k => { if (!allowed.includes(k)) err('unknown', { path: path + k }); });
    };

    let tpl;
    try {
        tpl = JSON.parse(text);
    } catch (e) {
        err('json', { detail: e.message });
        return { template: null, errors };
    }
    if (!isObject(tpl) || tpl.format !== FORMAT || tpl.version !== VERSION) {
        err('format', { format: FORMAT, version: VERSION });
        return { template: null, errors };
    }

    checkKeys(tpl, ['format', 'version', 'name', 'config', 'blinds', 'breaks', 'payouts', 'notes', 'rules'], '');

    if (tpl.name !== undefined && !isText(tpl.name)) err('text', { path: 'name' });

    if (tpl.config !== undefined) {
        if (!isObject(tpl.config)) {
            err('object', { path: 'config' });
        } else {
            checkKeys(tpl.config, Object.keys(CONFIG_FIELDS), 'config.');
            Object.entries(CONFIG_FIELDS).forEach(([field, rule]) => {
                const v = tpl.config[field];
                const path = 'config.' + field;
                if (v === undefined) return;
                if (rule.time) {
                    if (typeof v !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) err('time', { path });
                } else if (rule.text) {
                    if (!isText(v)) err('text', { path });
                } else if (rule.int) {
                    if (!isInt(v, rule.min)) err('int', { path, min: rule.min });
                } else if (typeof v !== 'number' || v < rule.min) {
                    err('number', { path, min: rule.min });
                }
            });
        }
    }

    if (tpl.blinds !== undefined) {
        if (!Array.isArray(tpl.blinds) || tpl.blinds.length < 2) {
            err('list', { path: 'blinds', min: 2 });
        } else {
            tpl.blinds.forEach((b, i) => {
                const ok = Array.isArray(b) && b.length === 2 && isInt(b[0], 1) && isInt(b[1], b[0]);
                if (!ok) err('blind', { level: i + 1 });
            });
        }
    }

    if (tpl.breaks !== undefined) {
        const levels = Array.isArray(tpl.blinds) ? tpl.blinds.length : currentLevels;
        const seen = new Set();
        if (!Array.isArray(tpl.breaks)) {
            err('list', { path: 'breaks', min: 0 });
        } else {
            tpl.breaks.forEach((b, i) => {
                const path = 'breaks[' + (i + 1) + ']';
                if (!isObject(b)) { err('object', { path }); return; }
                checkKeys(b, ['afterLevel', 'duration', 'label', 'message'], path + '.');
                if (!isInt(b.afterLevel, 1)) err('int', { path: path + '.afterLevel', min: 1 });
                else if (b.afterLevel >= levels) err('breakLevel', { path, max: levels - 1 });
                else if (seen.has(b.afterLevel)) err('breakTwice', { level: b.afterLevel });
                seen.add(b.afterLevel);
                if (!isInt(b.duration, 1)) err('int', { path: path + '.duration', min: 1 });
                ['label', 'message'].forEach(f => {
                    if (b[f] !== undefined && !isText(b[f])) err('text', { path: path + '.' + f });
                });
            });
        }
    }

    if (tpl.payouts !== undefined && tpl.payouts !== null) {
        const valid = Array.isArray(tpl.payouts) && tpl.payouts.length > 0 &&
            tpl.payouts.every(p => typeof p === 'number' && p >= 0);
        const sum = valid ? tpl.payouts.reduce((s, p) => s + p, 0) : 0;
        if (Math.abs(sum - 100) > 0.51) err('payouts', {});
    }

    if (tpl.notes !== undefined && !(Array.isArray(tpl.notes) && tpl.notes.length && tpl.notes.every(isText))) {
        err('textList', { path: 'notes' });
    }

    if (tpl.rules !== undefined) {
        if (!Array.isArray(tpl.rules) || !tpl.rules.length) {
            err('list', { path: 'rules', min: 1 });
        } else {
            tpl.rules.forEach((r, i) => {
                const path = 'rules[' + (i + 1) + ']';
                if (!isObject(r)) { err('object', { path }); return; }
                checkKeys(r, ['title', 'items'], path + '.');
                if (!isText(r.title)) err('text', { path: path + '.title' });
                if (!(Array.isArray(r.items) && r.items.length && r.items.every(isText))) {
                    err('textList', { path: path + '.items' });
                }
            });
        }
    }

    return { template: errors.length ? null : tpl, errors };
}

export function buildTemplate({ name, config, blindStructure, breaks, payoutConfig, notes, rules }) {
    const blinds = blindStructure.filter(s => !s.isBreak).map(s => [s.small, s.big]);
    const tpl = { format: FORMAT, version: VERSION };
    if (name) tpl.name = name;
    tpl.config = {};
    Object.keys(CONFIG_FIELDS).forEach(f => { if (config[f] !== undefined) tpl.config[f] = config[f]; });
    if (blinds.length >= 2) tpl.blinds = blinds;
    tpl.breaks = breaks.filter(b => b.afterLevel < blinds.length);
    tpl.payouts = payoutConfig || null;
    if (notes.length) tpl.notes = notes;
    tpl.rules = rules;
    return tpl;
}

// Pretty-printed, but with each blind level on a single line
export function stringifyTemplate(tpl) {
    const blinds = (tpl.blinds || []).map(b => '    [' + b.join(', ') + ']').join(',\n');
    return JSON.stringify({ ...tpl, blinds: tpl.blinds && '@@blinds' }, null, 2)
        .replace('"@@blinds"', () => '[\n' + blinds + '\n  ]') + '\n';
}

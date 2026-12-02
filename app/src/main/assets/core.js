'use strict';
const Book = (() => {
    const categories = {
        支出: ['餐饮', '交通', '学习', '日用', '娱乐', '其他支出'],
        收入: ['生活费', '奖助学金', '兼职', '其他收入']
    };
    const header = ['id', '类型', '金额', '日期', '类别', '备注'];
    const money = fen => (fen / 100).toFixed(2);
    function cents(value) {
        const s = String(value).trim();
        if (!/^(?:0|[1-9]\d{0,6})(?:\.\d{1,2})?$/.test(s))
            throw Error('金额需为正数，最多两位小数、七位整数。');
        const parts = s.split('.'),
              n = Number(parts[0]) * 100 + Number(((parts[1] || '') + '00').slice(0, 2));
        if (n <= 0) throw Error('金额必须大于零。');
        return n;
    }
    function dateOK(s) {
        if (!/^\d{4}-\d\d-\d\d$/.test(s) || s.slice(0, 4) < '1900') return false;
        const d = new Date(s + 'T12:00:00Z');
        return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
    }
    function valid(row) {
        if (!/^[a-zA-Z0-9_-]{1,64}$/.test(row.id)) throw Error('记录编号无效');
        if (!Object.prototype.hasOwnProperty.call(categories, row.type) ||
            !categories[row.type].includes(row.cat))
            throw Error('类型与类别不匹配');
        if (!dateOK(row.date)) throw Error('日期无效');
        if (typeof row.note !== 'string' || row.note.length > 240) throw Error('备注最多 240 字');
        if (!Number.isSafeInteger(row.fen) || row.fen <= 0 || row.fen > 999999999)
            throw Error('金额超出范围');
        return row;
    }
    function totals(rows) {
        let expense = 0, income = 0;
        const groups = {};
        for (const r of rows) {
            if (r.type === '收入')
                income += r.fen;
            else
                expense += r.fen;
            groups[r.cat] = (groups[r.cat] || 0) + r.fen;
        }
        return {expense, income, groups};
    }
    function facts(rows, month, budget) {
        const selected = rows.filter(r => r.date.startsWith(month)), t = totals(selected);
        const lines = [
            '[S1] ' + month + '，共 ' + selected.length + ' 笔，收入 ¥' + money(t.income) +
                '，支出 ¥' + money(t.expense) + '，净收支 ¥' + money(t.income - t.expense) + '。',
            '[S2] ' +
                (budget ?
                     '月预算 ¥' + money(budget) + '，剩余 ¥' + money(budget - t.expense) + '。' :
                     '本月尚未设置预算。')
        ];
        Object.entries(t.groups)
            .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
            .forEach(
                ([cat, n], i) =>
                    lines.push('[S' + (i + 3) + '] ' + cat + '合计 ¥' + money(n) + '。'));
        return lines.join('\n');
    }
    function csv(rows) {
        const quote = v => '"' + String(v).replace(/"/g, '""') + '"';
        return '\ufeff' +
            [header, ...rows.map(r => [r.id, r.type, money(r.fen), r.date, r.cat, r.note])]
                .map(r => r.map(quote).join(','))
                .join('\r\n');
    }
    function parse(s) {
        s = s.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n');
        const records = [];
        let cells = [], v = '', quoted = false, closed = false, bad = false, line = 1, start = 1;
        function finish() {
            cells.push(v);
            if (cells.length > 1 || cells[0] || bad) records.push({cells, line: start, bad});
            cells = [];
            v = '';
            closed = false;
            bad = false;
            start = line + 1;
        }
        for (let i = 0; i < s.length; i++) {
            const c = s[i];
            if (quoted) {
                if (c === '"') {
                    if (s[i + 1] === '"') {
                        v += '"';
                        i++;
                    } else {
                        quoted = false;
                        closed = true;
                    }
                } else
                    v += c;
            } else if (c === '\n')
                finish();
            else if (c === ',') {
                cells.push(v);
                v = '';
                closed = false;
            } else if (c === '"' && !v && !closed)
                quoted = true;
            else {
                if (closed || c === '"') bad = true;
                v += c;
            }
            if (c === '\n') line++;
        }
        bad = bad || quoted;
        finish();
        return records;
    }
    function ingest(source, existing) {
        const rec = parse(source), first = rec.shift();
        if (!first || first.bad || JSON.stringify(first.cells) !== JSON.stringify(header))
            throw Error('表头应为 ' + header.join(','));
        const seen = new Map(existing.map(r => [r.id, r])), added = [], issues = [];
        let duplicate = 0;
        for (const {cells, line, bad} of rec) {
            try {
                if (bad || cells.length !== 6) throw Error('列数或引号格式错误');
                const [id, type, amount, date, cat, note] = cells, r = valid({
                                                                       id,
                                                                       type,
                                                                       fen: cents(amount),
                                                                       date,
                                                                       cat,
                                                                       note
                                                                   });
                if (seen.has(id)) {
                    const old = seen.get(id);
                    if (['type', 'fen', 'date', 'cat', 'note'].some(k => r[k] !== old[k]))
                        throw Error('编号冲突，已保留原账目');
                    duplicate++;
                    continue;
                }
                seen.set(id, r);
                added.push(r);
            } catch (e) {
                issues.push('第 ' + line + ' 行：' + e.message);
            }
        }
        return {added, duplicate, issues};
    }
    return {categories, cents, money, dateOK, valid, totals, facts, csv, ingest};
})();
if (typeof module !== 'undefined') module.exports = Book;

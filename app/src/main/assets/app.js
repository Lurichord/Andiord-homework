'use strict';
const $ = id => document.getElementById(id);
const db = Object.assign(
    {rows: [], budgets: {}, bills: [], reviews: {}, settings: {}}, JSON.parse(Ledger.readState()));
const {categories, cents, money, totals} = Book;
const labels = Object.keys(categories);
const today = localDate(new Date());
let month = today.slice(0, 7), page = 'book', saveForm = null, pendingReview = null, toastTimer;
function localDate(d) {
    const pad = n => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}
function id() {
    return Array.from(crypto.getRandomValues(new Uint32Array(3)), n => n.toString(36)).join('-');
}
function persist() {
    if (!Ledger.save(JSON.stringify(db))) {
        Object.assign(db, JSON.parse(Ledger.readState()));
        throw Error('保存失败，请检查可用存储空间。');
    }
}
function notifyUser(text) {
    $('toast').textContent = text;
    $('toast').hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $('toast').hidden = true, 3400);
}
function element(tag, text, cls) {
    const el = document.createElement(tag);
    el.textContent = text;
    if (cls) el.className = cls;
    return el;
}
function options(select, items) {
    select.textContent = '';
    items.forEach(value => select.add(new Option(value, value)));
}
function button(text, action) {
    const b = element('button', text);
    b.type = 'button';
    b.onclick = action;
    return b;
}
function showPage(name) {
    page = name;
    document.querySelectorAll('.page').forEach(el => el.hidden = el.id !== name);
    document.querySelectorAll('nav button')
        .forEach(b => b.setAttribute('aria-current', String(b.dataset.page === name)));
    render();
    window.scrollTo(0, 0);
}
function render() {
    if (page === 'book') renderBook();
    if (page === 'bills') renderBills();
    if (page === 'review') renderReview();
}
function setMonth(value) {
    if (!/^\d{4}-\d\d$/.test(value)) return;
    month = value;
    $('month').value = value;
    $('reviewMonth').value = value;
    if (!$('day').value.startsWith(month)) $('day').value = month + '-01';
    render();
}
function openForm(title, fields, action) {
    $('formTitle').textContent = title;
    $('fields').textContent = '';
    $('error').textContent = '';
    for (const f of fields) {
        const lbl = element('label', f.label);
        lbl.htmlFor = 'f_' + f.key;
        let input = document.createElement(
            f.values                  ? 'select' :
                f.type === 'textarea' ? 'textarea' :
                                        'input');
        input.id = lbl.htmlFor;
        if (f.values)
            options(input, f.values);
        else if (f.type !== 'textarea')
            input.type = f.type || 'text';
        if (f.type === 'checkbox')
            input.checked = !!f.value;
        else
            input.value = f.value || '';
        if (f.limit) input.maxLength = f.limit;
        if (f.key === 'amount') input.inputMode = 'decimal';
        if (f.required) input.required = true;
        if (f.type === 'checkbox') {
            lbl.prepend(input);
            $('fields').appendChild(lbl);
        } else
            $('fields').append(lbl, input);
    }
    saveForm = action;
    $('editor').hidden = false;
}
const field = k => $('f_' + k).value.trim();
function closeForm() {
    $('editor').hidden = true;
    saveForm = null;
}
$('close').onclick = closeForm;
$('form').onsubmit = e => {
    e.preventDefault();
    try {
        saveForm();
        persist();
        closeForm();
        render();
        notifyUser('已保存');
    } catch (err) {
        $('error').textContent = err.message;
    }
};
function handleBack() {
    if (!$('editor').hidden) {
        closeForm();
        return true;
    }
    if (page !== 'book') {
        showPage('book');
        return true;
    }
    return false;
}
function put(list, value) {
    const i = list.findIndex(x => x.id === value.id);
    if (i < 0)
        list.push(value);
    else
        list[i] = value;
}
function removeButton(text, action) {
    const b = button(text, () => {
        if (!confirm(text + '？')) return;
        action();
        persist();
        closeForm();
        render();
        notifyUser('已移除');
    });
    $('fields').appendChild(b);
}
function editRow(row) {
    const type = row ? row.type : '支出',
          date = $('range').value === '按日' ? $('day').value :
        today.startsWith(month)              ? today :
                                               month + '-01';
    openForm(
        row ? '编辑账目' : '记一笔',
        [
            {key: 'type', label: '类型', values: labels, value: type},
            {key: 'amount', label: '金额（元）', value: row ? money(row.fen) : '', required: true},
            {
                key: 'date',
                label: '日期',
                type: 'date',
                value: row ? row.date : date,
                required: true
            },
            {
                key: 'cat',
                label: '类别',
                values: categories[type],
                value: row ? row.cat : categories[type][0]
            },
            {key: 'note', label: '备注', value: row ? row.note : '', limit: 240}
        ],
        () => {
            const record = Book.valid({
                id: row ? row.id : id(),
                type: field('type'),
                fen: cents(field('amount')),
                date: field('date'),
                cat: field('cat'),
                note: field('note')
            });
            put(db.rows, record);
            month = record.date.slice(0, 7);
            $('month').value = month;
            $('reviewMonth').value = month;
            $('day').value = record.date;
        });
    $('f_type').onchange = () => options($('f_cat'), categories[field('type')]);
    if (row)
        removeButton('删除这笔账目', () => {
            db.rows = db.rows.filter(r => r.id !== row.id);
        });
}
function renderBook() {
    const monthly = db.rows.filter(r => r.date.startsWith(month)), spent = totals(monthly).expense,
          budget = db.budgets[month] || 0;
    $('spent').textContent = '¥' + money(spent);
    $('budgetInfo').textContent = budget ? '月预算 ¥' + money(budget) : '尚未设置月预算';
    $('budgetBtn').textContent = budget ? '修改预算' : '设置预算';
    $('budgetBar').hidden = !budget;
    $('budgetBar').value = budget ? Math.min(100, 100 * spent / budget) : 0;
    $('remaining').textContent = budget ?
        (spent > budget ? '已超支 ¥' : '剩余额度 ¥') + money(Math.abs(budget - spent)) :
        '设置后可查看剩余额度';
    const daily = $('range').value === '按日';
    $('day').hidden = !daily;
    const cat = $('category').value;
    const rows =
        monthly
            .filter(
                r => (!daily || r.date === $('day').value) && (cat === '全部类别' || r.cat === cat))
            .sort((a, b) => b.date.localeCompare(a.date));
    const sum = totals(rows);
    $('summary').textContent =
        rows.length + ' 笔　收入 ¥' + money(sum.income) + '　支出 ¥' + money(sum.expense);
    const list = $('rows');
    list.textContent = '';
    if (!rows.length) list.appendChild(element('p', '这段时间没有符合条件的账目。', 'empty'));
    for (const r of rows) {
        const b = button('', () => editRow(r));
        b.className = 'entry item';
        const left = element('span', r.cat, 'rowTitle');
        left.appendChild(element('small', r.date + (r.note ? ' · ' + r.note : ''), 'meta'));
        b.append(
            left,
            element(
                'strong', (r.type === '收入' ? '+' : '−') + '¥' + money(r.fen),
                'amount ' + (r.type === '收入' ? 'income' : '')));
        list.appendChild(b);
    }
    const chart = $('chart');
    chart.textContent = '';
    const data = totals(rows.filter(r => r.type === $('chartType').value));
    const total = data.expense + data.income;
    if (!total)
        chart.appendChild(element('p', '此筛选范围内没有' + $('chartType').value + '。', 'hint'));
    for (const [name, amount] of Object.entries(data.groups).sort((a, b) => b[1] - a[1])) {
        const line = element('div', '', 'chartRow'), caption = element('div', ''),
              bar = document.createElement('progress');
        caption.append(
            element('span', name),
            element('span', '¥' + money(amount) + ' · ' + (100 * amount / total).toFixed(1) + '%'));
        bar.max = total;
        bar.value = amount;
        line.append(caption, bar);
        chart.appendChild(line);
    }
}
function editBill(b) {
    const d = new Date(Date.now() + 3600000),
          due = localDate(d) + 'T' +
        [d.getHours(), d.getMinutes()].map(v => String(v).padStart(2, '0')).join(':');
    openForm(
        b ? '编辑缴费计划' : '新缴费计划',
        [
            {key: 'name', label: '缴费项目', value: b ? b.name : '', limit: 60, required: true},
            {key: 'amount', label: '金额（元）', value: b ? money(b.fen) : '', required: true}, {
                key: 'due',
                label: '到期日期及时间',
                type: 'datetime-local',
                value: b ? b.due : due,
                required: true
            },
            {
                key: 'remind',
                label: ' 到期时发送系统通知',
                type: 'checkbox',
                value: b ? b.remind : true
            }
        ],
        () => {
            const name = field('name'), time = field('due').slice(0, 16);
            if (!name || !Book.dateOK(time.slice(0, 10)) ||
                !/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(time))
                throw Error('请填写项目和有效的到期时间。');
            put(db.bills, {
                id: b ? b.id : id(),
                name,
                fen: cents(field('amount')),
                due: time,
                remind: $('f_remind').checked,
                paid: b ? b.paid : false
            });
        });
    if (b)
        removeButton('取消这个计划', () => {
            db.bills = db.bills.filter(x => x.id !== b.id);
        });
}
function permissionStatus() {
    const n = Ledger.canNotify(), e = Ledger.canExact();
    $('permissions').textContent = (n ? '通知已开启。' : '通知已关闭，计划仍会保存在此。') +
        (e ? '可按设定时间提醒。' : '系统可能延迟提醒，可授权准时提醒。');
    $('allowNotify').hidden = n;
    $('allowExact').hidden = e;
}
function renderBills() {
    const list = $('billList');
    list.textContent = '';
    permissionStatus();
    if (!db.bills.length)
        list.appendChild(element('p', '暂无缴费计划。可以添加水费、网费或考试报名费。', 'empty'));
    for (const b of db.bills.slice().sort(
             (a, b) => Number(a.paid) - Number(b.paid) || a.due.localeCompare(b.due))) {
        const item = element('div', '', 'item'),
              left = element('div', b.name + '　¥' + money(b.fen), 'rowTitle');
        const status = b.paid ? '已缴' : new Date(b.due) < new Date() ? '逾期待缴' : '待缴';
        left.appendChild(element(
            'small',
            b.due.replace('T', ' ') + ' · ' + status +
                (b.paid       ? '' :
                     b.remind ? ' · 有提醒' :
                                ' · 提醒关闭'),
            'meta'));
        const act = element('div', '', 'actions');
        act.append(
            button('编辑', () => editBill(b)), button(b.paid ? '改为待缴' : '标记已缴', () => {
                b.paid = !b.paid;
                persist();
                renderBills();
            }));
        item.append(left, act);
        list.appendChild(item);
    }
}
function currentFacts(m) {
    return Book.facts(db.rows, m, db.budgets[m] || 0);
}
function renderReview() {
    const saved = db.reviews[month] || {}, facts = currentFacts(month);
    $('facts').textContent = facts;
    $('draft').value = saved.text || '';
    $('sourceDetails').hidden = !saved.facts;
    $('sourceFacts').textContent = saved.facts || '';
    $('draftStatus').textContent = saved.facts && saved.facts !== facts ?
        '账目或预算已更新，可重新生成回顾。' :
        saved.text ? '已保存，可继续编辑。' :
                     '';
    $('generate').disabled = !!pendingReview;
    $('generate').textContent = pendingReview ? '正在生成…' : '用大模型生成回顾';
    $('draft').disabled = !!pendingReview;
    $('reviewMonth').disabled = !!pendingReview;
}
function urlForModel(raw) {
    const url = new URL(raw.trim());
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash)
        throw Error('请填写有效的 HTTPS 模型接口。');
    let path = url.pathname.replace(/\/+$/, '');
    url.pathname = path.endsWith('/chat/completions') ? path : path + '/chat/completions';
    return url.toString();
}
function storeDraft() {
    const r = db.reviews[month] || {};
    db.reviews[month] = {text: $('draft').value, facts: r.facts || ''};
    persist();
}
$('draft').onchange = storeDraft;
$('saveDraft').onclick = () => {
    storeDraft();
    renderReview();
    notifyUser('回顾已保存');
};
$('generate').onclick = () => {
    if (!db.rows.some(r => r.date.startsWith(month)))
        return notifyUser('本月还没有账目，请先记一笔。');
    if (!db.settings.url || !db.settings.model) {
        showPage('settings');
        return notifyUser('请先保存模型地址和模型名。');
    }
    if ($('draft').value && !confirm('生成成功后将替换本月回顾，继续吗？')) return;
    const facts = currentFacts(month);
    pendingReview = {month, facts};
    renderReview();
    Ledger.review(db.settings.url, $('key').value.trim(), db.settings.model, facts);
};
function reviewDone(text, error) {
    if (!pendingReview) return;
    const job = pendingReview;
    pendingReview = null;
    if (!error) {
        const cited = text.match(/\bS\d+\b/g) || [];
        const known = new Set(job.facts.match(/\bS\d+\b/g));
        if (!cited.length || cited.some(ref => !known.has(ref)))
            error = '模型未正确引用本月统计，可重试；原回顾已保留。';
    }
    if (!error) {
        db.reviews[job.month] = {text, facts: job.facts};
        persist();
    }
    if (page === 'review') renderReview();
    notifyUser(error || '月度回顾已生成，可对照统计编辑。');
}
function importCSV(data) {
    try {
        const result = Book.ingest(data, db.rows);
        db.rows = db.rows.concat(result.added);
        persist();
        $('importInfo').textContent = '新增 ' + result.added.length + ' 笔，重复 ' +
            result.duplicate + ' 笔，无效 ' + result.issues.length + ' 行。' +
            (result.issues.length ? '\n' + result.issues.slice(0, 15).join('\n') : '');
        render();
        notifyUser('导入处理完成');
    } catch (e) {
        $('importInfo').textContent = e.message;
        notifyUser('导入失败，请检查文件');
    }
}
$('saveSettings').onclick = () => {
    try {
        const url = urlForModel($('endpoint').value), model = $('model').value.trim();
        if (!model) throw Error('请输入模型名。');
        db.settings = {url, model};
        persist();
        notifyUser('模型设置已保存');
    } catch (e) {
        notifyUser(e.message);
    }
};
$('load').onclick = () => Ledger.file(false, '');
$('export').onclick = () => Ledger.file(true, Book.csv(db.rows));
$('demo').onclick = () => {
    const rows = [
        ['支出', 1250, '餐饮', '午餐'], ['支出', 400, '交通', '公交'],
        ['支出', 3200, '学习', '教材'], ['收入', 150000, '生活费', '生活费'],
        ['支出', 1850, '餐饮', '晚餐']
    ].map(([type, fen, cat, note], i) => ({
              id: 'sample-' + month + '-' + i,
              type,
              fen,
              cat,
              note: '示例 · ' + note,
              date: month + '-0' + (i + 1)
          }));
    importCSV(Book.csv(rows));
    notifyUser('示例账目已处理，可到账本核对');
};
$('month').onchange = e => setMonth(e.target.value);
$('reviewMonth').onchange = e => setMonth(e.target.value);
$('day').onchange = () => {
    if (Book.dateOK($('day').value)) setMonth($('day').value.slice(0, 7));
};
$('chartType').onchange = $('category').onchange = $('range').onchange = renderBook;
$('budgetBtn').onclick = () => openForm(
    month + ' 月度预算', [{
        key: 'amount',
        label: '总支出预算（元）',
        value: db.budgets[month] ? money(db.budgets[month]) : '',
        required: true
    }],
    () => db.budgets[month] = cents(field('amount')));
$('addRow').onclick = () => editRow(null);
$('addBill').onclick = () => editBill(null);
$('allowNotify').onclick = () => Ledger.enableNotifications();
$('allowExact').onclick = () => Ledger.enableExact();
document.querySelectorAll('nav button').forEach(b => b.onclick = () => showPage(b.dataset.page));
options($('category'), ['全部类别', ...categories.支出, ...categories.收入]);
$('endpoint').value = db.settings.url || '';
$('model').value = db.settings.model || '';
$('day').value = today;
setMonth(month);
showPage('book');

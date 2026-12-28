/* Officer dashboard for AICTE Institution 360. Vanilla JS, no build step. */
(function () {
  'use strict';
  var esc = A360.escapeHtml;

  var state = {
    me: null,
    stats: null,
    bureaus: [],
    departments: [],
    complaints: [],
    alerts: [],
    requests: [],
    cases: [],
    currentCase: null,
    ws: null,
    module: 'overview',
  };

  var $ = function (id) { return document.getElementById(id); };
  function toast(msg, isError) {
    var t = $('toast');
    t.textContent = msg;
    t.classList.toggle('bg-rose-600', !!isError);
    t.classList.toggle('bg-slate-900', !isError);
    t.classList.remove('hidden');
    clearTimeout(t._h);
    t._h = setTimeout(function () { t.classList.add('hidden'); }, 3200);
  }

  var MODULES = [
    { id: 'overview', label: 'Overview & Analytics', icon: '📊' },
    { id: 'access', label: 'Access and Admin', icon: '🔐' },
    { id: 'integration', label: 'Integration', icon: '🔌' },
    { id: 'foundation', label: 'Data Foundation', icon: '🗄️' },
    { id: 'complaints', label: 'Complaint Management', icon: '📄' },
    { id: 'review', label: 'Human Review', icon: '🔎' },
    { id: 'coordination', label: 'Coordination and Actions', icon: '🤝' },
    { id: 'institution', label: 'Institution 360', icon: '🏛️' },
  ];

  var isOfficer = function () { return state.me && state.me.role === 'BUREAU_OFFICER'; };
  var isAdmin = function () { return state.me && state.me.role === 'ADMIN'; };

  /* ------------------------------------------------------------------ shell */
  function renderShell() {
    var initials = (state.me.name || '--').split(/\s+/).map(function (w) { return w[0]; }).join('').slice(0, 2).toUpperCase();
    $('avatar').textContent = initials;
    $('user-name').textContent = state.me.name;
    $('user-role').textContent = isOfficer()
      ? (state.me.departmentName || 'Department') + ' · ' + (state.me.bureauName || '')
      : (state.me.role === 'ADMIN' ? 'System administrator' : 'Executive officer');
    $('scope-badge').textContent = isOfficer() ? 'Department scope' : 'Aggregate scope (no complaint detail)';
    $('scope-badge').classList.remove('hidden');

    var navHtml = MODULES.map(function (m) {
      return '<button type="button" class="nav-btn flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-xs font-medium text-slate-600 transition hover:bg-slate-100" data-module="' + m.id + '">' +
        '<span aria-hidden="true">' + m.icon + '</span><span>' + esc(m.label) + '</span></button>';
    }).join('');
    $('sidebar').innerHTML = navHtml;
    $('mobile-nav').innerHTML = MODULES.map(function (m) { return '<option value="' + m.id + '">' + esc(m.label) + '</option>'; }).join('');

    $('sidebar').addEventListener('click', function (e) {
      var b = e.target.closest('.nav-btn');
      if (b) show(b.getAttribute('data-module'));
    });
    $('mobile-nav').addEventListener('change', function (e) { show(e.target.value); });
  }

  function show(id) {
    state.module = id;
    MODULES.forEach(function (m) {
      var panel = $('panel-' + m.id);
      if (panel) panel.classList.toggle('active', m.id === id);
    });
    Array.prototype.forEach.call(document.querySelectorAll('.nav-btn'), function (b) {
      var active = b.getAttribute('data-module') === id;
      b.classList.toggle('bg-blue-50', active);
      b.classList.toggle('text-blue-700', active);
      b.classList.toggle('font-semibold', active);
    });
    $('mobile-nav').value = id;
    load(id);
  }

  /* ------------------------------------------------------------- data loads */
  async function load(moduleId) {
    try {
      if (moduleId === 'overview') await renderOverview();
      else if (moduleId === 'access') await renderAccess();
      else if (moduleId === 'integration') await renderIntegration();
      else if (moduleId === 'foundation') await renderFoundation();
      else if (moduleId === 'complaints') await renderComplaints();
      else if (moduleId === 'review') await renderReview();
      else if (moduleId === 'coordination') await renderCoordination();
      else if (moduleId === 'institution') await renderInstitution();
    } catch (err) {
      if (err.status === 401) { window.location.href = 'login.html'; return; }
      $('body-' + moduleId).innerHTML = card('<p class="text-xs text-rose-700">' + esc(err.message) + '</p>');
    }
  }

  async function refreshAll() {
    state.stats = null;
    await load(state.module);
    await loadAlerts(true);
  }

  function card(inner, extra) {
    return '<div class="rounded-xl border border-slate-200 bg-white p-5 shadow-sm ' + (extra || '') + '">' + inner + '</div>';
  }
  function badge(text, tone) {
    var tones = { blue: 'bg-blue-50 text-blue-800', green: 'bg-emerald-50 text-emerald-800', amber: 'bg-amber-50 text-amber-800', rose: 'bg-rose-50 text-rose-800', slate: 'bg-slate-100 text-slate-700' };
    return '<span class="rounded-full px-2.5 py-0.5 text-[10px] font-bold ' + (tones[tone] || tones.slate) + '">' + esc(text) + '</span>';
  }

  async function renderOverview() {
    var host = $('body-overview');
    host.innerHTML = card('<p class="text-xs text-slate-600">' + (isOfficer() ? 'Your department only' : 'All institutions — aggregate data only') + '</p><label for="overview-days" class="mt-3 block text-xs font-semibold">Complaint submission period</label><select id="overview-days" class="input mt-1"><option value="0">All time</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option><option value="365">Last 365 days</option></select>') + '<div id="overview-results" class="mt-4" aria-live="polite"></div>';
    var picker = $('overview-days');
    var output = $('overview-results');
    var sequence = 0;
    function empty() { return '<p class="mt-3 text-xs text-slate-500">No complaints in this period.</p>'; }
    function bars(title, rows) {
      var max = Math.max(1, ...rows.map(r => Number(r.n)));
      return card('<h3 class="text-sm font-bold">' + esc(title) + '</h3>' + (rows.length ? rows.slice().sort((a,b) => b.n-a.n).map(function(r) {
        var w = 280 * Number(r.n) / max;
        return '<div class="mt-3 text-xs"><div class="flex justify-between gap-2"><span>' + esc(r.label) + '</span><strong>' + esc(r.n) + '</strong></div><svg class="w-full" viewBox="0 0 280 9" role="img" aria-label="' + esc(r.label + ': ' + r.n) + '"><rect width="280" height="9" rx="4" fill="#e2e8f0"/><rect width="' + w + '" height="9" rx="4" fill="#2563eb"><title>' + esc(r.label + ': ' + r.n) + '</title></rect></svg></div>';
      }).join('') : empty()));
    }
    function trend(rows) {
      if (!rows.length) return card('<h3 class="text-sm font-bold">Monthly submissions</h3>' + empty());
      var max = Math.max(1, ...rows.map(r => Number(r.n)));
      var pts = rows.map((r,i) => [38 + i* (420/Math.max(1,rows.length-1)), 160-130*Number(r.n)/max]);
      var grid = [0,.25,.5,.75,1].map(f => '<line x1="38" x2="458" y1="'+(160-130*f)+'" y2="'+(160-130*f)+'" stroke="#e2e8f0"/><text x="32" y="'+(164-130*f)+'" text-anchor="end" font-size="10" fill="#64748b">'+Math.round(max*f)+'</text>').join('');
      return card('<h3 class="text-sm font-bold">Monthly submissions</h3><svg class="mt-4 w-full" viewBox="0 0 480 195" role="img" aria-label="Monthly complaint submissions">'+grid+'<polyline fill="none" stroke="#2563eb" stroke-width="3" points="'+pts.map(p=>p.join(',')).join(' ')+'"/>'+pts.map((p,i)=>'<circle cx="'+p[0]+'" cy="'+p[1]+'" r="5" fill="#2563eb" tabindex="0"><title>'+esc(rows[i].label+': '+rows[i].n)+'</title></circle>'+((i===0||i===rows.length-1||i%Math.ceil(rows.length/6)===0)?'<text x="'+p[0]+'" y="180" text-anchor="middle" font-size="9" fill="#64748b">'+esc(rows[i].label)+'</text>':'')).join('')+'</svg><details class="mt-2 text-xs"><summary>View monthly values</summary>'+rows.map(r=>'<p>'+esc(r.label)+': '+esc(r.n)+'</p>').join('')+'</details>');
    }
    function donut(a) {
      if (!a.total) return card('<h3 class="text-sm font-bold">Complaint outcomes</h3>'+empty());
      var rows = [['Open',a.open,'#d97706'],['Closed',a.closed,'#059669'],['Rejected',a.rejected,'#dc2626']], offset=0;
      var rings=rows.map(r=>{var len=100*r[1]/a.total;var s='<circle cx="60" cy="60" r="43" fill="none" stroke="'+r[2]+'" stroke-width="18" pathLength="100" stroke-dasharray="'+len+' '+(100-len)+'" stroke-dashoffset="'+(-offset)+'" transform="rotate(-90 60 60)"><title>'+r[0]+': '+r[1]+'</title></circle>';offset+=len;return len?s:'';}).join('');
      return card('<h3 class="text-sm font-bold">Complaint outcomes</h3><svg class="mx-auto mt-3 w-full max-w-xs" viewBox="0 0 120 120" role="img" aria-label="Complaint outcomes">'+rings+'<text x="60" y="59" text-anchor="middle" font-size="17" font-weight="bold" fill="#0f172a">'+esc(a.total)+'</text><text x="60" y="73" text-anchor="middle" font-size="8" fill="#64748b">Complaints</text></svg>'+rows.map(r=>'<div class="mt-2 flex justify-between text-xs"><span><svg width="10" height="10" class="inline-block mr-2"><circle cx="5" cy="5" r="5" fill="'+r[2]+'"/></svg>'+r[0]+'</span><strong>'+esc(r[1])+' ('+(100*r[1]/a.total).toFixed(1)+'%)</strong></div>').join(''));
    }
    function riskPanel(data) {
      var labels = {unresolved:'Open complaints',priority:'Open high-priority complaints',recurring:'Open complaints in recurring categories',aged:'Open over 30 days',crossBureau:'Open cross-bureau complaints'};
      var advice = {unresolved:'Review pending workload.',priority:'Review urgent cases first.',recurring:'Investigate repeated categories.',aged:'Review aged cases and applicable deadlines.',crossBureau:'Coordinate with relevant bureaus.'};
      return card('<h3 class="text-sm font-bold">Institutional risk indicators</h3><p class="mt-2 text-xs text-slate-600">Experimental triage index, not an official rating. Uses current complaint status in the selected submission period. Open over 30 days is an ageing indicator, not an SLA breach. Demo records are fictional. Minimum five complaints per institution.</p>' + data.institutions.map(function(r){
        var tone = r.level==='Critical'||r.level==='High'?'rose':r.level==='Moderate'?'amber':r.level==='Low'?'green':'slate';
        var keys=Object.keys(data.weights);
        var top=keys.slice().sort((a,b)=>data.weights[b]*r[b]-data.weights[a]*r[a])[0];
        return '<div class="mt-4 border-t border-slate-200 pt-3"><div class="flex flex-wrap justify-between gap-2 text-sm"><strong>'+esc(r.name)+'</strong>'+badge(r.level,tone)+'<strong>'+ (r.score===null?'N/A':esc(r.score)+'/100')+'</strong></div><p class="mt-1 text-xs text-slate-500">'+esc(r.total)+' complaints</p><details class="mt-2 text-xs"><summary>Score breakdown and suggested action</summary>'+keys.map(k=>'<p class="mt-1">'+esc(labels[k])+': '+esc(r[k])+'/'+esc(r.total)+' (weight '+esc(data.weights[k])+'%)</p>').join('')+'<p class="mt-2 font-semibold">'+esc(r.score===null?'Collect more records before scoring.':r[top]>0?advice[top]:'Continue routine monitoring.')+'</p></details></div>';
      }).join('') + '<p class="mt-4 text-xs text-slate-500">Score = sum of weighted factor counts divided by total complaints. Recurring means at least three open complaints in the same category and institution. Factors can overlap. Thresholds are illustrative and unvalidated.</p>', 'mt-4');
    }
    function addReport(a, risk, period) {
      if (!state.me || !['ADMIN','EXECUTIVE_OFFICER'].includes(state.me.role)) return;
      var lines = ['Institution 360 - Executive summary', 'Independent prototype; not an official AICTE report.', 'Generated: ' + new Date().toISOString(), 'Submission period: ' + period, 'Current status of complaints submitted in this period.', '', 'Total: '+a.total, 'Open: '+a.open, 'Closed: '+a.closed, 'Rejected: '+a.rejected, 'Closure rate: '+(a.total?(100*a.closed/a.total).toFixed(1)+'%':'N/A')];
      [['Monthly submissions',a.monthly],['Categories',a.categories],['Current status',a.statuses]].forEach(function(group){
        lines.push('',group[0]); group[1].forEach(function(r){lines.push(r.label+': '+r.n);});
      });
      lines.push('', 'Institutional risk indicators (experimental; not official ratings)');
      if (!risk) lines.push('Risk data unavailable.');
      else risk.institutions.forEach(function(r){
        var advice={unresolved:'Review pending workload.',priority:'Review urgent cases.',recurring:'Investigate recurring categories.',aged:'Review aged cases.',crossBureau:'Coordinate with relevant bureaus.'};
        var keys=Object.keys(risk.weights), top=keys.slice().sort((x,y)=>risk.weights[y]*r[y]-risk.weights[x]*r[x])[0];
        lines.push('',r.name+': '+(r.score===null?'N/A':r.score+'/100')+' ('+r.level+'), '+r.total+' complaints');
        keys.forEach(k=>lines.push(k+': '+r[k]+'/'+r.total+'; weight '+risk.weights[k]+'%'));
        lines.push('Suggested action: '+(r.score===null?'Collect more records before scoring.':r[top]>0?advice[top]:'Continue routine monitoring.'));
      });
      lines.push('', 'Risk thresholds are illustrative and unvalidated. Open over 30 days is not an SLA breach. Demo data is fictional.');
      var report=lines.join('\n');
      output.insertAdjacentHTML('afterbegin',card('<h3 class="text-sm font-bold">Executive report</h3><p class="mt-2 text-xs text-slate-600">Download an aggregate snapshot for the selected period. No individual complaint details.</p><button type="button" id="download-executive-report" class="mt-3 rounded-lg bg-blue-700 px-4 py-2 text-xs font-bold text-white">Download executive report (.txt)</button>','mb-4'));
      $('download-executive-report').addEventListener('click',function(){
        var url=URL.createObjectURL(new Blob([report],{type:'text/plain;charset=utf-8'}));
        var link=document.createElement('a'); link.href=url; link.download='institution-360-executive-report-'+new Date().toISOString().slice(0,10)+'.txt';
        document.body.appendChild(link); link.click(); link.remove(); setTimeout(function(){URL.revokeObjectURL(url);},1000);
      });
    }
    async function draw() {
      var ticket = ++sequence;
      output.textContent = 'Loading analytics...';
      try {
        var a = await A360.api('/stats/overview?days=' + encodeURIComponent(picker.value));
        if (ticket !== sequence) return;
        output.innerHTML = '<div class="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">' + statTile('Total complaints', a.total) + statTile('Open', a.open) + statTile('Closed', a.closed) + statTile('Rejected', a.rejected) + statTile('Closure rate', a.total ? (100*a.closed/a.total).toFixed(1)+'%' : 'N/A') + '</div><p class="my-3 text-xs text-slate-500">Closure rate = closed complaints / all submitted complaints in the selected period. Status reflects current records.</p><div class="grid gap-4 lg:grid-cols-2">' + trend(a.monthly) + donut(a) + bars('Complaint categories', a.categories) + bars('Current status', a.statuses) + '</div>';
        if (!isOfficer()) {
          try {
            var risk = await A360.api('/stats/risk?days=' + encodeURIComponent(picker.value));
            if (ticket === sequence) { output.insertAdjacentHTML('beforeend',riskPanel(risk)); addReport(a,risk,picker.options[picker.selectedIndex].text); }
          } catch (err) { if (ticket === sequence) { output.insertAdjacentHTML('beforeend',card('<p class="text-xs text-rose-700">Risk indicators unavailable: '+esc(err.message)+'</p>','mt-4')); addReport(a,null,picker.options[picker.selectedIndex].text); } }
        }
      } catch (e) { if (ticket === sequence) output.textContent = e.message; }
    }
    picker.addEventListener('change', draw);
    await draw();
  }

  async function getStats() {
    if (!state.stats) state.stats = await A360.api('/stats/summary');
    return state.stats;
  }

  /* ------------------------------------------------- (1) Access and Admin */
  async function renderAccess() {
    var me = state.me;
    var html = card(
      '<h3 class="text-sm font-bold text-slate-900">Your session</h3>' +
      '<dl class="mt-3 grid gap-3 text-xs sm:grid-cols-2">' +
        row('Signed in as', me.name) + row('Email', me.email) + row('Role', me.role) +
        row('Bureau', me.bureauName || '—') + row('Department', me.departmentName || '—') +
        row('Case chat', me.canAccessChat ? 'Permitted (you are a bureau officer)' : 'Blocked for your role') +
      '</dl>',
    );

    if (isAdmin()) {
      html += card('<h3 class="text-sm font-bold text-slate-900">Create an officer account</h3>' +
        '<form id="user-form" class="mt-3 grid gap-3 text-xs sm:grid-cols-2">' +
          field('Full name', '<input id="u-name" class="input" required>') +
          field('Email', '<input id="u-email" type="email" class="input" required>') +
          field('Role', '<select id="u-role" class="input"><option value="BUREAU_OFFICER">Bureau officer</option><option value="EXECUTIVE_OFFICER">Executive officer</option><option value="ADMIN">Administrator</option></select>') +
          field('Bureau', '<select id="u-bureau" class="input"></select>') +
          field('Department', '<select id="u-dept" class="input" disabled></select>') +
          field('Temporary password', '<input id="u-pass" type="text" class="input" minlength="8" required placeholder="At least 8 characters">') +
          '<div class="sm:col-span-2"><button type="submit" class="rounded-lg bg-blue-700 px-4 py-2.5 text-xs font-bold text-white hover:bg-blue-800">Create account</button></div>' +
        '</form>', 'mt-4');
      html += card('<h3 class="text-sm font-bold text-slate-900">Accounts</h3><div id="user-list" class="mt-3 overflow-x-auto text-xs">Loading…</div>', 'mt-4');
      html += card('<h3 class="text-sm font-bold text-slate-900">Audit log (latest 200)</h3><div id="audit-list" class="mt-3 overflow-x-auto text-xs">Loading…</div>', 'mt-4');
    } else {
      html += card('<h3 class="text-sm font-bold text-slate-900">Account management</h3><p class="mt-2 text-xs text-slate-600">Creating, disabling and resetting officer accounts is restricted to administrators. Your access is limited to the department you signed in with.</p>', 'mt-4');
    }

    $('body-access').innerHTML = html;
    if (isAdmin()) { await setupAdmin(); }
  }

  function row(label, value) {
    return '<div><dt class="text-[10px] font-bold uppercase tracking-wider text-slate-500">' + esc(label) + '</dt>' +
      '<dd class="mt-0.5 font-semibold text-slate-800">' + esc(value || '—') + '</dd></div>';
  }
  function field(label, input, span) {
    return '<div class="' + (span || '') + '"><label class="block font-semibold text-slate-700">' + esc(label) + '</label>' + input + '</div>';
  }

  async function setupAdmin() {
    if (!state.bureaus.length) {
      var data = await A360.loadBureaus();
      state.bureaus = data.bureaus || [];
      state.departments = state.bureaus.reduce(function (acc, b) { return acc.concat(b.departments); }, []);
    }
    var bSel = $('u-bureau');
    bSel.innerHTML = '<option value="">Select…</option>' + state.bureaus.map(function (b) { return '<option value="' + esc(b.id) + '">' + esc(b.name) + '</option>'; }).join('');
    bSel.addEventListener('change', function () {
      var b = state.bureaus.find(function (x) { return x.id === bSel.value; });
      var d = $('u-dept');
      d.disabled = !b;
      d.innerHTML = b ? '<option value="">Select…</option>' + b.departments.map(function (x) { return '<option value="' + esc(x.id) + '">' + esc(x.name) + '</option>'; }).join('') : '';
    });
    $('u-role').addEventListener('change', function () {
      var officer = $('u-role').value === 'BUREAU_OFFICER';
      $('u-bureau').disabled = !officer;
      $('u-dept').disabled = !officer || !$('u-bureau').value;
    });

    $('user-form').addEventListener('submit', async function (ev) {
      ev.preventDefault();
      try {
        await A360.api('/admin/users', {
          method: 'POST',
          body: {
            name: $('u-name').value.trim(), email: $('u-email').value.trim(), role: $('u-role').value,
            bureauId: $('u-bureau').value || null, departmentId: $('u-dept').value || null,
            password: $('u-pass').value,
          },
        });
        toast('Account created.');
        $('user-form').reset();
        await loadUsers();
      } catch (e) { toast(e.message, true); }
    });

    await loadUsers();
    await loadAudit();
  }

  async function loadUsers() {
    var data = await A360.api('/admin/users');
    var rows = (data.users || []).map(function (u) {
      return '<tr class="border-b border-slate-100">' +
        '<td class="py-2 pr-3 font-semibold">' + esc(u.name) + (u.isDemo ? ' <span class="text-[9px] text-amber-700">DEMO</span>' : '') + '</td>' +
        '<td class="py-2 pr-3">' + esc(u.email) + '</td>' +
        '<td class="py-2 pr-3">' + esc(u.role) + '</td>' +
        '<td class="py-2 pr-3">' + esc(u.departmentName || u.bureauName || '—') + '</td>' +
        '<td class="py-2 pr-3">' + badge(u.status, u.status === 'ACTIVE' ? 'green' : 'rose') + '</td>' +
        '<td class="py-2"><button data-toggle="' + esc(u.id) + '" data-status="' + (u.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE') + '" class="rounded border border-slate-300 px-2 py-1 text-[10px] font-semibold hover:bg-slate-50">' + (u.status === 'ACTIVE' ? 'Disable' : 'Enable') + '</button> ' +
        '<button data-reset="' + esc(u.id) + '" class="rounded border border-slate-300 px-2 py-1 text-[10px] font-semibold hover:bg-slate-50">Reset password</button></td>' +
      '</tr>';
    }).join('');
    $('user-list').innerHTML = '<table class="w-full text-left"><thead><tr class="border-b border-slate-200 text-[10px] uppercase tracking-wider text-slate-500"><th class="py-2 pr-3">Name</th><th class="py-2 pr-3">Email</th><th class="py-2 pr-3">Role</th><th class="py-2 pr-3">Scope</th><th class="py-2 pr-3">Status</th><th class="py-2">Actions</th></tr></thead><tbody>' + rows + '</tbody></table>';
    $('user-list').addEventListener('click', async function (e) {
      var t = e.target.closest('button');
      if (!t) return;
      if (t.hasAttribute('data-toggle')) {
        try { await A360.api('/admin/users/' + t.getAttribute('data-toggle'), { method: 'PATCH', body: { status: t.getAttribute('data-status') } }); toast('Account updated.'); loadUsers(); }
        catch (err) { toast(err.message, true); }
      } else if (t.hasAttribute('data-reset')) {
        var pw = window.prompt('New password (at least 8 characters):');
        if (!pw) return;
        try { await A360.api('/admin/users/' + t.getAttribute('data-reset') + '/reset-password', { method: 'POST', body: { password: pw } }); toast('Password reset.'); }
        catch (err) { toast(err.message, true); }
      }
    });
  }

  async function loadAudit() {
    var data = await A360.api('/admin/audit?limit=200');
    var rows = (data.logs || []).map(function (l) {
      return '<tr class="border-b border-slate-100"><td class="py-1.5 pr-3 font-mono text-[10px] text-slate-500">' + esc(A360.fmtDate(l.created_at)) + '</td>' +
        '<td class="py-1.5 pr-3 font-semibold">' + esc(l.actor_label || 'System') + '</td>' +
        '<td class="py-1.5 pr-3">' + badge(l.event, 'slate') + '</td>' +
        '<td class="py-1.5 pr-3 text-slate-600">' + esc(l.target || '') + '</td>' +
        '<td class="py-1.5 text-slate-500">' + esc(l.details || '') + '</td></tr>';
    }).join('');
    $('audit-list').innerHTML = '<table class="w-full text-left text-[11px]"><tbody>' + rows + '</tbody></table>';
  }

  /* -------------------------------------------------------- (2) Integration */
  async function renderIntegration() {
    var stats = await getStats();
    var sync = stats.sync || { configured: false, sources: [] };
    var html = card(
      '<h3 class="text-sm font-bold text-slate-900">External complaint ingestion</h3>' +
      '<p class="mt-2 text-xs text-slate-600">The platform only ingests from PGRC / RB when real credentials exist in <code class="rounded bg-slate-100 px-1">.env</code>. There is no simulated sync and no fake success message.</p>' +
      '<div class="mt-4 grid gap-3 sm:grid-cols-2">' +
        (sync.sources || []).map(function (s) {
          return '<div class="rounded-lg border border-slate-200 p-3"><p class="text-xs font-bold">' + esc(s.id) + '</p>' +
            '<p class="mt-1">' + (s.configured ? badge('Configured', 'green') : badge('Not configured', 'amber')) + '</p></div>';
        }).join('') +
      '</div>' +
      '<div class="mt-4 flex flex-wrap items-center gap-3">' +
        '<button id="sync-run" class="rounded-lg bg-blue-700 px-4 py-2.5 text-xs font-bold text-white hover:bg-blue-800 ' + (sync.configured && isAdmin() ? '' : 'cursor-not-allowed opacity-60') + '" ' + (sync.configured && isAdmin() ? '' : 'disabled') + '>' + (sync.configured ? 'Run ingestion' : 'Not configured') + '</button>' +
        '<button id="sync-refresh" class="rounded-lg border border-slate-300 px-4 py-2.5 text-xs font-bold hover:bg-slate-50">Refresh from server</button>' +
      '</div>' +
      '<div id="sync-result" class="mt-3 text-xs text-slate-600"></div>' +
      (isAdmin() ? '' : '<p class="mt-2 text-[11px] text-slate-500">Only an administrator can trigger ingestion.</p>')
    );
    $('body-integration').innerHTML = html;
    $('sync-refresh').addEventListener('click', function () { state.stats = null; load('integration'); });
    if (sync.configured && isAdmin()) {
      $('sync-run').addEventListener('click', async function () {
        $('sync-result').textContent = 'Contacting the configured endpoint…';
        try {
          var out = await A360.api('/sync/run', { method: 'POST' });
          $('sync-result').innerHTML = 'Ingested <strong>' + out.ingested + '</strong> record(s). ' +
            (out.results || []).map(function (r) { return esc(r.source) + ': ' + r.ingested + '/' + r.received; }).join(' · ');
          toast('Ingestion complete: ' + out.ingested + ' record(s).');
        } catch (e) {
          $('sync-result').innerHTML = '<span class="text-rose-700">' + esc(e.message) + '</span>';
          toast(e.message, true);
        }
      });
    }
  }

  /* ------------------------------------------------------ (3) Data Foundation */
  async function renderFoundation() {
    var html = card(
      '<div class="flex flex-wrap items-center justify-between gap-3">' +
        '<div><h3 class="text-sm font-bold text-slate-900">Institutions</h3><p class="mt-1 text-xs text-slate-600">Bureaus and departments are placeholders until replaced with the official list.</p></div>' +
        '<input id="inst-search" class="input max-w-xs" placeholder="Search name or AICTE ID">' +
      '</div><div id="inst-list" class="mt-4 overflow-x-auto text-xs">Loading…</div>'
    );
    $('body-foundation').innerHTML = html;
    var run = async function () {
      var q = $('inst-search').value.trim();
      var data = await A360.api('/institutions?q=' + encodeURIComponent(q));
      var rows = (data.institutions || []).map(function (i) {
        return '<tr class="border-b border-slate-100"><td class="py-2 pr-3 font-semibold">' + esc(i.name) + '</td>' +
          '<td class="py-2 pr-3 font-mono">' + esc(i.aicte_id || '—') + '</td><td class="py-2 pr-3">' + esc(i.type || '—') + '</td>' +
          '<td class="py-2 pr-3">' + esc([i.district, i.state].filter(Boolean).join(', ') || '—') + '</td>' +
          '<td class="py-2"><button data-inst="' + esc(i.id) + '" class="rounded border border-slate-300 px-2 py-1 text-[10px] font-semibold hover:bg-slate-50">Open 360°</button></td></tr>';
      }).join('');
      $('inst-list').innerHTML = rows ? '<table class="w-full text-left"><thead><tr class="border-b border-slate-200 text-[10px] uppercase tracking-wider text-slate-500"><th class="py-2 pr-3">Institution</th><th class="py-2 pr-3">AICTE ID</th><th class="py-2 pr-3">Type</th><th class="py-2 pr-3">Location</th><th class="py-2"></th></tr></thead><tbody>' + rows + '</tbody></table>'
        : '<p class="text-xs text-slate-500">No institutions match that search.</p>';
    };
    var timer = null;
    $('inst-search').addEventListener('input', function () { clearTimeout(timer); timer = setTimeout(run, 250); });
    $('inst-list').addEventListener('click', function (e) {
      var b = e.target.closest('[data-inst]');
      if (!b) return;
      state.institutionId = b.getAttribute('data-inst');
      show('institution');
    });
    await run();
  }

  /* -------------------------------------------------- (4) Complaint Management */
  // Advisory priority, calculated only from records already authorised for this officer.
  function complaintPriority(c, now) {
    if (['Closed','Rejected'].includes(c.status)) return {score:0, label:'Completed', reason:'No active triage required'};
    var age = Math.max(0, Math.floor((now - Date.parse(c.created_at))/86400000));
    var urgency = String(c.urgency || '').toLowerCase();
    var score = urgency === 'critical' ? 80 : urgency === 'high' ? 50 : urgency === 'low' ? 5 : 15;
    var reasons = ['Reported urgency: ' + (c.urgency || 'Normal')];
    if (Number.isFinite(age) && age >= 30) { score += 25; reasons.push('Open 30+ days'); }
    else if (Number.isFinite(age) && age >= 7) { score += 10; reasons.push('Open 7+ days'); }
    if (/ragging|harassment|safety/i.test(c.category || '')) { score += 35; reasons.push('Safety-related category: review promptly'); }
    score = Math.min(100, score);
    return {score:score,label:score>=80?'Critical':score>=50?'High':score>=25?'Medium':'Low',reason:reasons.join(' · ')};
  }
  function priorityCell(c) {
    var p = complaintPriority(c, Date.now());
    return '<strong>' + esc(p.label) + ' · ' + p.score + '/100</strong><div class="text-[10px] text-slate-600">' + esc(p.reason) + '</div>';
  }
  async function renderComplaints() {
    var stats = await getStats();
    if (!isOfficer()) {
      var agg = '<div class="grid gap-4 sm:grid-cols-3">' +
        statTile('Total complaints', stats.totalComplaints) +
        statTile('Last ' + stats.windowDays + ' days', stats.recentComplaints) +
        statTile('Departments involved', (stats.byDepartment || []).length) +
        '</div>';
      agg += card('<h3 class="mt-0 text-sm font-bold">By bureau</h3>' + miniTable(stats.byBureau, 'bureau'), 'mt-4');
      agg += card('<h3 class="text-sm font-bold">By department</h3>' + miniTable(stats.byDepartment, 'department'), 'mt-4');
      agg += card('<h3 class="text-sm font-bold">By status</h3>' + miniTable(stats.byStatus, 'status'), 'mt-4');
      agg += card('<p class="text-xs text-slate-600">Executives and administrators see aggregate counts only. Complaint-level records and confidential fields are not exposed to this role.</p>', 'mt-4');
      $('body-complaints').innerHTML = agg;
      return;
    }

    var html = '<div class="grid gap-4 sm:grid-cols-3">' +
      statTile('Routed to your department', stats.complaints) +
      statTile('Still open', stats.openComplaints) +
      statTile('New alerts', stats.newAlerts) +
      '</div>';
    html += card(
      '<div class="flex flex-wrap items-center justify-between gap-3">' +
        '<h3 class="text-sm font-bold text-slate-900">Complaints routed to ' + esc(state.me.departmentName) + '</h3>' +
        '<div class="flex gap-2"><input id="c-search" class="input max-w-xs" placeholder="Search subject or reference">' +
        '<a href="/api/complaints/export.csv" class="rounded-lg border border-slate-300 px-3 py-2 text-xs font-bold hover:bg-slate-50">Export CSV</a></div>' +
      '</div><p class="mt-2 text-xs text-slate-600">Advisory priority queue: reported urgency, age and safety category. Sorted within the latest 300 matching records. Not an SLA or automatic escalation; officers retain control of actions.</p><div id="c-list" class="mt-4 overflow-x-auto text-xs">Loading…</div>', 'mt-4');
    $('body-complaints').innerHTML = html;

    var run = async function () {
      var q = $('c-search').value.trim();
      var data = await A360.api('/complaints?q=' + encodeURIComponent(q));
      state.complaints = (data.complaints || []).slice();
      var now = Date.now();
      state.complaints.sort(function(a,b){return complaintPriority(b,now).score-complaintPriority(a,now).score;});
      $('c-list').innerHTML = state.complaints.length
        ? '<table class="w-full text-left"><thead><tr class="border-b border-slate-200 text-[10px] uppercase tracking-wider text-slate-500"><th class="py-2 pr-3">Reference</th><th class="py-2 pr-3">Institution</th><th class="py-2 pr-3">Category</th><th class="py-2 pr-3">Complainant</th><th class="py-2 pr-3">Status</th><th class="py-2 pr-3">Suggested priority</th><th class="py-2"></th></tr></thead><tbody>' +
          state.complaints.map(function (c) {
            return '<tr class="border-b border-slate-100"><td class="py-2 pr-3 font-mono font-semibold">' + esc(c.id) + '</td>' +
              '<td class="py-2 pr-3">' + esc(c.institution_name) + '</td><td class="py-2 pr-3">' + esc(c.category) + '</td>' +
              '<td class="py-2 pr-3">' + esc(c.complainant_name) + (c.identity_redacted ? ' ' + badge('Confidential', 'amber') : '') + '</td>' +
              '<td class="py-2 pr-3">' + badge(c.status, 'blue') + '</td><td class="py-2 pr-3">' + priorityCell(c) + '</td>' +
              '<td class="py-2"><button data-cid="' + esc(c.id) + '" class="rounded border border-slate-300 px-2 py-1 text-[10px] font-semibold hover:bg-slate-50">Open</button></td></tr>';
          }).join('') + '</tbody></table>'
        : '<p class="text-xs text-slate-500">No complaints are routed to your department yet.</p>';
    };
    var timer2 = null;
    $('c-search').addEventListener('input', function () { clearTimeout(timer2); timer2 = setTimeout(run, 250); });
    $('c-list').addEventListener('click', function (e) {
      var b = e.target.closest('[data-cid]');
      if (b) openComplaint(b.getAttribute('data-cid'));
    });
    await run();
  }

  function statTile(label, value) {
    return '<div class="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"><p class="text-[10px] font-bold uppercase tracking-wider text-slate-500">' + esc(label) + '</p>' +
      '<p class="mt-1 text-2xl font-bold text-slate-900">' + esc(value === undefined || value === null ? '—' : value) + '</p></div>';
  }
  function miniTable(rows, labelKey) {
    if (!rows || !rows.length) return '<p class="mt-2 text-xs text-slate-500">No data yet.</p>';
    return '<table class="mt-2 w-full text-left text-xs"><tbody>' + rows.map(function (r) {
      return '<tr class="border-b border-slate-100"><td class="py-1.5">' + esc(r[labelKey]) + '</td><td class="py-1.5 text-right font-bold">' + esc(r.n) + '</td></tr>';
    }).join('') + '</tbody></table>';
  }

  async function openComplaint(id) {
    try {
      var data = await A360.api('/complaints/' + encodeURIComponent(id));
      var c = data.complaint;
      var routes = (c.routes || []).map(function (r) {
        return '<li class="rounded-lg border border-slate-200 p-3"><p class="text-xs font-bold">' + esc(r.department_name) + ' · ' + esc(r.bureau_name) + (r.is_primary ? ' ' + badge('Primary', 'blue') : '') + '</p>' +
          '<p class="mt-1 text-[11px] text-slate-600">' + esc(r.reason) + '</p>' +
          '<p class="mt-1 text-[10px] text-slate-500">Origin: ' + esc(r.origin) + ' · confidence ' + Math.round(r.confidence * 100) + '%</p></li>';
      }).join('');
      var atts = (c.attachments || []).map(function (a) { return '<li class="text-[11px] text-slate-600">' + esc(a.filename) + ' (' + Math.round(a.size / 1024) + ' KB)</li>'; }).join('') || '<li class="text-[11px] text-slate-500">None</li>';

      var html = '<div class="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/50 p-4 backdrop-blur-sm" id="c-modal">' +
        '<div class="w-full max-w-2xl rounded-xl border border-slate-200 bg-white p-5 shadow-xl">' +
        '<div class="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">' +
          '<div><p class="text-[10px] font-bold uppercase tracking-wider text-slate-500">Complaint</p><h3 class="text-base font-bold text-slate-900">' + esc(c.id) + '</h3></div>' +
          '<button id="c-close" class="rounded border border-slate-300 px-2 py-1 text-xs">Close</button></div>' +
        '<dl class="mt-4 grid gap-3 text-xs sm:grid-cols-2">' +
          row('Institution', c.institution_name) + row('Category', c.category) + row('Urgency', c.urgency) +
          row('Suggested priority', complaintPriority(c, Date.now()).label + ' — ' + complaintPriority(c, Date.now()).reason) + row('Status', c.status) + row('Submitted', A360.fmtDate(c.created_at)) +
          row('Complainant', c.complainant_name) + row('Email', c.complainant_email) + row('Mobile', c.complainant_mobile) +
        '</dl>' +
        (c.identity_redacted ? '<p class="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">This complainant asked for confidentiality. Name, email, mobile and ID are withheld from officer views and exports.</p>' : '') +
        '<div class="mt-4"><p class="text-[10px] font-bold uppercase tracking-wider text-slate-500">Subject</p><p class="mt-1 text-sm font-semibold">' + esc(c.subject) + '</p>' +
        '<p class="mt-3 whitespace-pre-wrap text-xs text-slate-700">' + esc(c.description) + '</p></div>' +
        '<div class="mt-4"><p class="text-[10px] font-bold uppercase tracking-wider text-slate-500">Evidence</p><ul class="mt-1 list-disc pl-5">' + atts + '</ul></div>' +
        '<div class="mt-4"><p class="text-[10px] font-bold uppercase tracking-wider text-slate-500">Routing (explainable)</p><ul class="mt-2 space-y-2">' + routes + '</ul></div>' +
        '<div class="mt-5 border-t border-slate-100 pt-4">' +
          '<div class="flex flex-wrap items-center gap-2">' +
            '<label class="text-xs font-semibold">Set status</label>' +
            '<select id="c-status" class="rounded-lg border border-slate-300 px-2 py-1.5 text-xs">' +
              ['Received', 'Under Review', 'Action Taken', 'Closed', 'Rejected'].map(function (s) { return '<option ' + (s === c.status ? 'selected' : '') + '>' + s + '</option>'; }).join('') +
            '</select>' +
            '<button id="c-status-save" class="rounded-lg bg-blue-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-blue-800">Update</button>' +
            '<button id="c-transfer" class="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-bold hover:bg-slate-50">Request another department</button>' +
          '</div>' +
          '<div id="c-transfer-box" class="mt-3 hidden rounded-lg border border-slate-200 p-3">' +
            '<label class="text-xs font-semibold">Target department</label>' +
            '<select id="c-target" class="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs"></select>' +
            '<label class="mt-2 block text-xs font-semibold">Reason (required)</label>' +
            '<textarea id="c-reason" class="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs" rows="3" placeholder="Why should another department handle this?"></textarea>' +
            '<button id="c-transfer-send" class="mt-2 rounded-lg bg-navy-800 px-3 py-1.5 text-xs font-bold text-white hover:bg-navy-900">Send request</button>' +
          '</div>' +
        '</div></div></div>';
      var wrap = document.createElement('div');
      wrap.innerHTML = html;
      document.body.appendChild(wrap.firstChild);

      $('c-close').addEventListener('click', function () { $('c-modal').remove(); });
      $('c-modal').addEventListener('click', function (e) { if (e.target.id === 'c-modal') e.target.remove(); });
      $('c-status-save').addEventListener('click', async function () {
        try { await A360.api('/complaints/' + c.id + '/status', { method: 'POST', body: { status: $('c-status').value } }); toast('Status updated.'); $('c-modal').remove(); load('complaints'); }
        catch (e2) { toast(e2.message, true); }
      });
      $('c-transfer').addEventListener('click', function () { $('c-transfer-box').classList.remove('hidden'); });
      $('c-transfer-send').addEventListener('click', async function () {
        try {
          await A360.api('/complaints/' + c.id + '/request-department', { method: 'POST', body: { toDepartmentId: $('c-target').value, reason: $('c-reason').value.trim() } });
          toast('Request sent to the other department.');
          $('c-modal').remove();
        } catch (e2) { toast(e2.message, true); }
      });

      // department options
      if (!state.bureaus.length) { var b = await A360.loadBureaus(); state.bureaus = b.bureaus || []; }
      var opts = [];
      state.bureaus.forEach(function (bu) { bu.departments.forEach(function (d) { if (d.id !== state.me.departmentId) opts.push('<option value="' + esc(d.id) + '">' + esc(d.name) + ' (' + esc(bu.name) + ')</option>'); }); });
      $('c-target').innerHTML = opts.join('');
    } catch (err) {
      toast(err.message, true);
    }
  }

  /* ------------------------------------------------------------- (5) Human Review */
  async function renderReview() {
    var stats = await getStats();
    if (!isOfficer()) {
      var html = '<div class="grid gap-4 sm:grid-cols-3">' + (stats.alertsByType || []).map(function (a) { return statTile(a.type.replace(/_/g, ' '), a.n); }).join('') + '</div>';
      html += card('<p class="text-xs text-slate-600">Executives and administrators see alert counts only. The alert list, linked complaint IDs and case-opening actions belong to the departments concerned.</p>', 'mt-4');
      $('body-review').innerHTML = html || card('<p class="text-xs text-slate-500">No alerts yet.</p>');
      return;
    }
    var html2 = card('<div class="flex items-center justify-between"><h3 class="text-sm font-bold text-slate-900">Alerts for your department</h3><button id="alerts-refresh" class="rounded border border-slate-300 px-3 py-1.5 text-xs font-semibold hover:bg-slate-50">Refresh</button></div><div id="alert-list" class="mt-4 space-y-3 text-xs">Loading…</div>');
    html2 += card('<h3 class="text-sm font-bold text-slate-900">Department transfer requests</h3><div id="req-list" class="mt-3 space-y-2 text-xs">Loading…</div>', 'mt-4');
    $('body-review').innerHTML = html2;
    $('alerts-refresh').addEventListener('click', function () { loadAlerts(); loadRequests(); });
    await loadAlerts();
    await loadRequests();
  }

  async function loadAlerts(quiet) {
    if (!isOfficer()) return;
    var data = await A360.api('/alerts');
    state.alerts = data.alerts || [];
    var newCount = state.alerts.filter(function (a) { return a.status === 'NEW'; }).length;
    var badgeEl = $('bell-badge');
    badgeEl.textContent = newCount;
    badgeEl.classList.toggle('hidden', newCount === 0);
    renderBell();
    var listEl = $('alert-list');
    if (!listEl) return;
    listEl.innerHTML = state.alerts.length ? state.alerts.map(alertCard).join('') : '<p class="text-slate-500">No alerts. Alerts appear here when a rule fires.</p>';
    if (!quiet) wireAlertButtons();
    else wireAlertButtons();
  }

  function alertCard(a) {
    var counts = Object.keys(a.counts || {}).map(function (k) { return k + ': ' + a.counts[k]; }).join(' · ');
    var links = (a.complaint_ids || []).map(function (id) { return '<span class="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px]">' + esc(id) + '</span>'; }).join(' ');
    var actions = a.status === 'NEW' || a.status === 'ACKNOWLEDGED'
      ? '<button data-ack="' + esc(a.id) + '" class="rounded border border-slate-300 px-2 py-1 text-[10px] font-semibold hover:bg-slate-50">Acknowledge</button>' +
        (a.case_id ? '' : '<button data-case="' + esc(a.id) + '" class="rounded bg-emerald-700 px-2 py-1 text-[10px] font-semibold text-white hover:bg-emerald-800">Open cross-bureau case</button>') +
        '<button data-dismiss="' + esc(a.id) + '" class="rounded border border-slate-300 px-2 py-1 text-[10px] font-semibold hover:bg-slate-50">Dismiss</button>'
      : (a.case_id ? '<a href="#" data-opencase="' + esc(a.case_id) + '" class="text-emerald-700 underline">Open the case room</a>' : '');
    return '<div class="rounded-xl border ' + (a.status === 'NEW' ? 'border-amber-300 bg-amber-50/50' : 'border-slate-200') + ' p-3">' +
      '<div class="flex flex-wrap items-center justify-between gap-2">' +
        '<p class="font-bold text-slate-900">' + esc(a.message) + '</p>' + badge(a.status.replace('_', ' '), a.status === 'NEW' ? 'amber' : 'slate') + '</div>' +
      '<p class="mt-1 text-[10px] text-slate-500">Rule: ' + esc(a.rule) + (counts ? ' · ' + esc(counts) : '') + ' · raised ' + esc(A360.fmtDate(a.created_at)) + '</p>' +
      '<p class="mt-2 flex flex-wrap gap-1">' + links + '</p>' +
      (a.dismiss_reason ? '<p class="mt-1 text-[10px] text-slate-500">Dismissed: ' + esc(a.dismiss_reason) + '</p>' : '') +
      (actions ? '<div class="mt-2 flex flex-wrap gap-2">' + actions + '</div>' : '') +
    '</div>';
  }

  function wireAlertButtons() {
    var listEl = $('alert-list');
    if (!listEl) return;
    listEl.onclick = async function (e) {
      var t = e.target.closest('button, a');
      if (!t) return;
      try {
        if (t.hasAttribute('data-ack')) {
          await A360.api('/alerts/' + t.getAttribute('data-ack'), { method: 'PATCH', body: { status: 'ACKNOWLEDGED' } });
          toast('Alert acknowledged.'); loadAlerts();
        } else if (t.hasAttribute('data-dismiss')) {
          var reason = window.prompt('Reason for dismissing this alert (required):');
          if (!reason) return;
          await A360.api('/alerts/' + t.getAttribute('data-dismiss'), { method: 'PATCH', body: { status: 'DISMISSED', reason: reason } });
          toast('Alert dismissed.'); loadAlerts();
        } else if (t.hasAttribute('data-case')) {
          var out = await A360.api('/alerts/' + t.getAttribute('data-case') + '/open-case', { method: 'POST', body: {} });
          toast('Case opened.');
          state.openCaseId = out.caseId;
          loadAlerts();
          show('coordination');
        } else if (t.hasAttribute('data-opencase')) {
          e.preventDefault();
          state.openCaseId = t.getAttribute('data-opencase');
          show('coordination');
        }
      } catch (err) { toast(err.message, true); }
    };
  }

  function renderBell() {
    var list = $('bell-list');
    if (!isOfficer()) { list.innerHTML = '<p class="p-3 text-slate-500">Alerts are not available to your role.</p>'; return; }
    list.innerHTML = state.alerts.slice(0, 8).map(function (a) {
      return '<div class="border-b border-slate-100 p-3"><p class="font-semibold text-slate-800">' + esc(a.message) + '</p>' +
        '<p class="mt-0.5 text-[10px] text-slate-500">' + esc(a.rule) + ' · ' + esc(A360.fmtDate(a.created_at)) + '</p></div>';
    }).join('') || '<p class="p-3 text-slate-500">No alerts.</p>';
  }

  async function loadRequests() {
    var data = await A360.api('/department-requests');
    state.requests = data.requests || [];
    $('req-list').innerHTML = state.requests.length ? state.requests.map(function (r) {
      var actions = r.status === 'PENDING'
        ? '<button data-accept="' + esc(r.id) + '" class="rounded bg-emerald-700 px-2 py-1 text-[10px] font-semibold text-white hover:bg-emerald-800">Accept</button>' +
          '<button data-reject="' + esc(r.id) + '" class="rounded border border-slate-300 px-2 py-1 text-[10px] font-semibold hover:bg-slate-50">Reject</button>'
        : '';
      return '<div class="rounded-lg border border-slate-200 p-3"><p class="font-semibold">' + esc(r.subject) + ' · ' + esc(r.institution_name) + '</p>' +
        '<p class="mt-1 text-[11px] text-slate-600">From ' + esc(r.from_department_name) + ' (' + esc(r.from_bureau_name) + '): ' + esc(r.reason) + '</p>' +
        '<p class="mt-1 text-[10px] text-slate-500">' + badge(r.status, r.status === 'PENDING' ? 'amber' : 'slate') + '</p>' +
        (actions ? '<div class="mt-2 flex gap-2">' + actions + '</div>' : '') + '</div>';
    }).join('') : '<p class="text-slate-500">No transfer requests addressed to your department.</p>';

    $('req-list').onclick = async function (e) {
      var t = e.target.closest('button');
      if (!t) return;
      try {
        if (t.hasAttribute('data-accept')) { await A360.api('/department-requests/' + t.getAttribute('data-accept') + '/accept', { method: 'POST', body: {} }); toast('Request accepted; complaint routed to you.'); }
        if (t.hasAttribute('data-reject')) { var note = window.prompt('Reason for rejecting (optional):') || ''; await A360.api('/department-requests/' + t.getAttribute('data-reject') + '/reject', { method: 'POST', body: { note: note } }); toast('Request rejected.'); }
        loadRequests();
      } catch (err) { toast(err.message, true); }
    };
  }

  /* ------------------------------------------- (6) Coordination and Actions */
  async function renderCoordination() {
    var stats = await getStats();
    if (!isOfficer()) {
      var agg = await A360.api('/cases/aggregate');
      var html = '<div class="grid gap-4 sm:grid-cols-4">' +
        statTile('Cases (total)', agg.stats.total) + statTile('Open', agg.stats.open) +
        statTile('Overdue', agg.stats.overdue) + statTile('Closed', agg.stats.closed) + '</div>';
      html += card('<p class="text-xs text-slate-600">Case chat and case detail are restricted to bureau officers who are participants. Executives and administrators are refused by the server on every case endpoint and on the chat websocket.</p>', 'mt-4');
      $('body-coordination').innerHTML = html;
      return;
    }
    var data = await A360.api('/cases');
    state.cases = data.cases || [];
    var html2 = '<div class="grid gap-4 lg:grid-cols-[320px_1fr]">' +
      card('<h3 class="text-sm font-bold text-slate-900">Your case rooms</h3><div id="case-list" class="mt-3 space-y-2 text-xs">' +
        (state.cases.length ? state.cases.map(function (c) {
          return '<button data-case-id="' + esc(c.id) + '" class="case-btn w-full rounded-lg border border-slate-200 p-3 text-left hover:bg-slate-50">' +
            '<span class="block font-semibold text-slate-800">' + esc(c.title) + '</span>' +
            '<span class="mt-1 block text-[10px] text-slate-500">' + esc(c.status) + ' · updated ' + esc(A360.fmtDate(c.updated_at)) + '</span></button>';
        }).join('') : '<p class="text-slate-500">No case rooms yet. Open one from an alert in Human Review.</p>') +
      '</div>') +
      '<div id="case-detail">' + card('<p class="text-xs text-slate-500">Select a case room to open its chat, timeline and action tracker.</p>') + '</div>' +
    '</div>';
    $('body-coordination').innerHTML = html2;

    $('case-list').addEventListener('click', function (e) {
      var b = e.target.closest('[data-case-id]');
      if (b) openCase(b.getAttribute('data-case-id'));
    });
    if (state.openCaseId) { var id = state.openCaseId; state.openCaseId = null; openCase(id); }
  }

  async function openCase(caseId) {
    try {
      var data = await A360.api('/cases/' + encodeURIComponent(caseId));
      state.currentCase = data;
      renderCaseRoom(data);
      connectWs(caseId);
    } catch (err) { toast(err.message, true); }
  }

  function renderCaseRoom(data) {
    var c = data.data.case;
    var caseId = c.id;
    var participants = data.data.participants.map(function (p) {
      return '<li class="flex items-center justify-between"><span>' + esc(p.name) + '</span><span class="text-[10px] text-slate-500">' + esc(p.department_name || '') + '</span></li>';
    }).join('');
    var complaints = data.data.complaints.map(function (x) { return '<li class="font-mono text-[10px]">' + esc(x.id) + ' · ' + esc(x.category) + '</li>'; }).join('');
    var actions = renderActions(data.data.actions, caseId);
    var timeline = (data.messages || []).map(function (m) {
      if (m.kind === 'SYSTEM') return '<li class="text-[11px] italic text-slate-500">' + esc(m.body) + ' · ' + esc(A360.fmtDate(m.created_at)) + '</li>';
      return '<li class="rounded-lg border border-slate-200 p-2"><p class="text-[10px] font-bold text-slate-700">' + esc(m.sender_name || 'Unknown') +
        ' <span class="font-normal text-slate-500">· ' + esc(m.department_name || '') + ' · ' + esc(A360.fmtDate(m.created_at)) + '</span></p>' +
        '<p class="mt-1 whitespace-pre-wrap text-xs text-slate-700">' + esc(m.body) + '</p></li>';
    }).join('');

    $('case-detail').innerHTML =
      card('<div class="flex flex-wrap items-start justify-between gap-2"><div><h3 class="text-base font-bold text-slate-900">' + esc(c.title) + '</h3>' +
        '<p class="mt-1 text-[11px] text-slate-500">' + esc(c.institution_name || '') + ' · linked: ' + complaints + '</p></div>' + badge(c.status, c.status === 'OPEN' ? 'green' : 'slate') + '</div>' +
        '<div class="mt-3 grid gap-4 sm:grid-cols-2"><div><p class="text-[10px] font-bold uppercase tracking-wider text-slate-500">Participants</p><ul class="mt-1 space-y-1 text-[11px]">' + participants + '</ul>' +
        '<div class="mt-2 flex gap-2"><select id="add-colleague" class="rounded-lg border border-slate-300 px-2 py-1 text-[11px]"></select>' +
        '<button id="add-colleague-btn" class="rounded border border-slate-300 px-2 py-1 text-[10px] font-semibold hover:bg-slate-50">Add colleague</button></div></div>' +
        '<div><p class="text-[10px] font-bold uppercase tracking-wider text-slate-500">Attachments</p>' +
        '<form id="case-attach" class="mt-1 flex gap-2"><input type="file" id="case-file" accept=".pdf,.jpg,.jpeg,.png" class="text-[10px]"><button class="rounded border border-slate-300 px-2 py-1 text-[10px] font-semibold hover:bg-slate-50">Upload</button></form></div>' +
        '</div>') +
      card('<h4 class="text-sm font-bold text-slate-900">Action tracker</h4><div id="action-tracker">' + actions + '</div>' +
        '<form id="action-form" class="mt-3 grid gap-2 text-xs sm:grid-cols-4">' +
          '<input id="a-title" class="input sm:col-span-2" placeholder="Action title" required>' +
          '<input id="a-due" type="date" class="input">' +
          '<select id="a-priority" class="input"><option>Low</option><option selected>Normal</option><option>High</option><option>Critical</option></select>' +
          '<button class="rounded-lg bg-blue-700 px-3 py-2 text-xs font-bold text-white hover:bg-blue-800 sm:col-span-4">Add action</button>' +
        '</form>', 'mt-4') +
      card('<h4 class="text-sm font-bold text-slate-900">Case chat <span class="text-[10px] font-normal text-slate-500">(messages cannot be edited or deleted)</span></h4>' +
        '<ul id="chat-log" class="mt-3 max-h-72 space-y-2 overflow-y-auto custom-scrollbar text-xs">' + timeline + '</ul>' +
        '<form id="chat-form" class="mt-3 flex gap-2"><input id="chat-input" class="input flex-1" placeholder="Write a message" autocomplete="off">' +
        '<button class="rounded-lg bg-emerald-700 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-800">Send</button></form>' +
        '<p id="chat-status" class="mt-1 text-[10px] text-slate-500"></p>', 'mt-4') +
      card('<div class="flex justify-end"><button id="close-case" class="rounded-lg border border-rose-300 px-3 py-2 text-xs font-bold text-rose-700 hover:bg-rose-50">Close case</button></div>', 'mt-4');

    wireCaseRoom(data, caseId);
  }

  function renderActions(actions, caseId) {
    if (!actions.length) return '<p class="mt-2 text-xs text-slate-500">No actions yet.</p>';
    return '<table class="mt-2 w-full text-left text-xs"><thead><tr class="border-b border-slate-200 text-[10px] uppercase text-slate-500"><th class="py-1.5">Title</th><th class="py-1.5">Assignee</th><th class="py-1.5">Due</th><th class="py-1.5">Priority</th><th class="py-1.5">Status</th></tr></thead><tbody>' +
      actions.map(function (a) {
        return '<tr class="border-b border-slate-100"><td class="py-1.5">' + esc(a.title) + '</td><td class="py-1.5">' + esc(a.assignee_name || '—') + '</td>' +
          '<td class="py-1.5">' + esc(a.due_date || '—') + (a.overdue ? ' ' + badge('Overdue', 'rose') : '') + '</td>' +
          '<td class="py-1.5">' + esc(a.priority) + '</td>' +
          '<td class="py-1.5"><select data-action="' + esc(a.id) + '" class="rounded border border-slate-300 px-1 py-0.5 text-[10px]">' +
            ['PENDING', 'IN_PROGRESS', 'DONE', 'CANCELLED'].map(function (s) { return '<option ' + (s === a.status ? 'selected' : '') + '>' + s + '</option>'; }).join('') +
          '</select></td></tr>';
      }).join('') + '</tbody></table>';
  }

  function wireCaseRoom(data, caseId) {
    var log = $('chat-log');
    $('chat-form').addEventListener('submit', function (e) {
      e.preventDefault();
      var body = $('chat-input').value.trim();
      if (!body) return;
      if (state.ws && state.ws.readyState === WebSocket.OPEN) {
        state.ws.send(JSON.stringify({ type: 'message', body: body }));
        $('chat-input').value = '';
      } else {
        A360.api('/cases/' + caseId + '/messages', { method: 'POST', body: { body: body } })
          .then(function () { $('chat-input').value = ''; openCase(caseId); })
          .catch(function (err) { toast(err.message, true); });
      }
    });

    $('action-form').addEventListener('submit', async function (e) {
      e.preventDefault();
      try {
        await A360.api('/cases/' + caseId + '/actions', { method: 'POST', body: { title: $('a-title').value.trim(), due_date: $('a-due').value || null, priority: $('a-priority').value } });
        toast('Action added.'); openCase(caseId);
      } catch (err) { toast(err.message, true); }
    });

    $('action-tracker').addEventListener('change', async function (e) {
      var s = e.target.closest('select[data-action]');
      if (!s) return;
      try { await A360.api('/cases/' + caseId + '/actions/' + s.getAttribute('data-action'), { method: 'PATCH', body: { status: s.value } }); toast('Action updated.'); openCase(caseId); }
      catch (err) { toast(err.message, true); }
    });

    $('close-case').addEventListener('click', async function () {
      if (!window.confirm('Close this case? The chat history stays in the audit trail.')) return;
      try { await A360.api('/cases/' + caseId + '/close', { method: 'POST' }); toast('Case closed.'); openCase(caseId); load('coordination'); }
      catch (err) { toast(err.message, true); }
    });

    $('case-attach').addEventListener('submit', async function (e) {
      e.preventDefault();
      var f = $('case-file').files[0];
      if (!f) return;
      var fd = new FormData(); fd.append('file', f);
      try { await A360.api('/cases/' + caseId + '/attachments', { method: 'POST', body: fd }); toast('Attachment uploaded.'); openCase(caseId); }
      catch (err) { toast(err.message, true); }
    });

    // colleagues in own bureau
    A360.api('/colleagues').then(function (res) {
      var sel = $('add-colleague');
      if (!sel) return;
      var inCase = {};
      data.data.participants.forEach(function (p) { inCase[p.user_id] = true; });
      sel.innerHTML = (res.colleagues || []).filter(function (c) { return !inCase[c.id]; })
        .map(function (c) { return '<option value="' + esc(c.id) + '">' + esc(c.name) + '</option>'; }).join('') || '<option value="">No colleagues available</option>';
    }).catch(function () {});

    $('add-colleague-btn').addEventListener('click', async function () {
      var v = $('add-colleague').value;
      if (!v) return;
      try { await A360.api('/cases/' + caseId + '/participants', { method: 'POST', body: { colleagueId: v } }); toast('Colleague added.'); openCase(caseId); }
      catch (err) { toast(err.message, true); }
    });
  }

  function connectWs(caseId) {
    if (state.ws) { try { state.ws.close(); } catch (e) {} state.ws = null; }
    if (!state.me.canAccessChat) { $('chat-status').textContent = 'Chat is blocked for your role.'; return; }
    var proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
    try {
      var ws = new WebSocket(proto + '://' + window.location.host + '/ws?caseId=' + encodeURIComponent(caseId));
      state.ws = ws;
      ws.onopen = function () { $('chat-status').textContent = 'Live — messages appear instantly.'; };
      ws.onmessage = function (ev) {
        try {
          var msg = JSON.parse(ev.data);
          if (msg.type === 'message' && msg.message) appendMessage(msg.message);
        } catch (e) {}
      };
      ws.onerror = function () { $('chat-status').textContent = 'Live connection unavailable — messages will still save on send.'; };
      ws.onclose = function (ev) {
        if (ev.code === 4403 || ev.code === 1006) $('chat-status').textContent = 'Live connection closed.';
      };
    } catch (e) {
      $('chat-status').textContent = 'Live connection unavailable.';
    }
  }

  function appendMessage(m) {
    var log = $('chat-log');
    if (!log) return;
    var li = document.createElement('li');
    li.className = 'rounded-lg border border-slate-200 p-2';
    li.innerHTML = '<p class="text-[10px] font-bold text-slate-700">' + esc(m.sender_name || 'You') +
      ' <span class="font-normal text-slate-500">· ' + esc(A360.fmtDate(m.created_at)) + '</span></p>' +
      '<p class="mt-1 whitespace-pre-wrap text-xs text-slate-700">' + esc(m.body) + '</p>';
    log.appendChild(li);
    log.scrollTop = log.scrollHeight;
  }

  /* ------------------------------------------------------- (7) Institution 360 */
  async function renderInstitution() {
    var html = card('<div class="flex flex-wrap items-center justify-between gap-3"><div><h3 class="text-sm font-bold text-slate-900">Institution profile</h3>' +
      '<p class="mt-1 text-xs text-slate-600">Pick an institution to see every complaint linked to it, the departments involved, and related-issue suggestions.</p></div>' +
      '<select id="inst-pick" class="input max-w-sm"></select></div><div id="inst-profile" class="mt-4"></div>');
    $('body-institution').innerHTML = html;
    var res = await A360.api('/institutions');
    var list = res.institutions || [];
    $('inst-pick').innerHTML = list.map(function (i) { return '<option value="' + esc(i.id) + '">' + esc(i.name) + '</option>'; }).join('') || '<option value="">No institutions</option>';
    if (state.institutionId) $('inst-pick').value = state.institutionId;

    var draw = async function () {
      var id = $('inst-pick').value;
      if (!id) { $('inst-profile').innerHTML = '<p class="text-xs text-slate-500">No institution selected.</p>'; return; }
      if (!isOfficer()) {
        // Executive / Admin view: Aggregate stats for this institution only
        try {
          var res = await A360.api('/stats/institution/' + encodeURIComponent(id));
          var html = '<div class="grid gap-3 sm:grid-cols-3">' +
            statTile('Total Complaints', res.total) +
            statTile('Open', res.open) +
            statTile('Involved Depts', res.involvedDepts) +
            '</div>';
          html += '<div class="mt-4">' + card('<h4 class="text-sm font-bold text-slate-900">Department distribution</h4><div class="mt-3 space-y-2">' +
            res.byDepartment.map(function(d) {
              return '<div class="flex items-center justify-between text-xs text-slate-600"><span>' + esc(d.name) + ' (' + esc(d.bureau) + ')</span><span class="font-bold">' + d.count + '</span></div>';
            }).join('') +
            '</div><p class="mt-4 text-[11px] text-slate-500 italic">Complaint-level records, confidential identities, and internal chat history are hidden from executives to preserve investigative integrity.</p>') + '</div>';
          $('inst-profile').innerHTML = html;
        } catch (e) {
          $('inst-profile').innerHTML = '<p class="text-xs text-rose-600">Failed to load institution profile: ' + esc(e.message) + '</p>';
        }
        return;
      }
      var all = state.complaints.length ? state.complaints : (await A360.api('/complaints')).complaints;
      state.complaints = all;
      var mine = all.filter(function (c) { return c.institution_id === id; });
      if (!mine.length) { $('inst-profile').innerHTML = '<p class="text-xs text-slate-500">No complaints routed to your department for this institution.</p>'; return; }
      var depts = {};
      mine.forEach(function (c) { (c.routes || []).forEach(function (r) { depts[r.department_name] = (depts[r.department_name] || 0) + 1; }); });
      $('inst-profile').innerHTML =
        '<div class="grid gap-3 sm:grid-cols-3">' + statTile('Complaints visible to you', mine.length) +
        statTile('Departments involved (from your view)', Object.keys(depts).length) + statTile('Open', mine.filter(function (c) { return c.status !== 'Closed' && c.status !== 'Rejected'; }).length) + '</div>' +
        '<div class="mt-4">' + card('<h4 class="text-sm font-bold">Complaints</h4><ul class="mt-2 space-y-2 text-xs">' +
          mine.map(function (c) { return '<li class="rounded-lg border border-slate-200 p-2"><span class="font-mono font-semibold">' + esc(c.id) + '</span> · ' + esc(c.subject) + ' ' + badge(c.status, 'blue') + '</li>'; }).join('') +
        '</ul><p class="mt-3 text-[11px] text-slate-500">Related-issue suggestions come from a TF-IDF cosine similarity score over complaint descriptions. It is a text-overlap measure, not a machine-learning model.</p>') + '</div>';
    };
    $('inst-pick').addEventListener('change', draw);
    await draw();
  }

  /* ------------------------------------------------------------------- boot */
  async function boot() {
    var me;
    try { me = (await A360.api('/auth/me')).user; }
    catch (e) { window.location.href = 'login.html'; return; }
    state.me = me;
    renderShell();
    show('overview');
    await loadAlerts();
    $('logout').addEventListener('click', function () { A360.logout(); });
    $('refresh').addEventListener('click', refreshAll);
    $('bell').addEventListener('click', function () {
      var m = $('bell-menu');
      m.classList.toggle('hidden');
      $('bell').setAttribute('aria-expanded', String(!m.classList.contains('hidden')));
    });
    $('bell-more').addEventListener('click', function () { $('bell-menu').classList.add('hidden'); show('review'); });
    document.addEventListener('click', function (e) {
      if (!e.target.closest('#bell-menu') && !e.target.closest('#bell')) $('bell-menu').classList.add('hidden');
    });
  }

  boot();
})();

(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.ComplaintNLP=factory();})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
const rules = [
['Fee / refund issue','PGRC_FIN','fee|fees|refund|tuition|overcharging|caution deposit'],
['Admission irregularity','RB_APPR','admission|admissions|seat allotment|admission quota'],
['Examination / results','PGRC_EXAM','exam|examination|results|result|revaluation|marksheet'],
['Ragging','PGRC_WELF','ragging|hazing'],
['Harassment (including workplace / women)','PGRC_WELF','harassment|sexual harassment|bullying|abuse'],
['Harassment of SC/ST/minority students or staff','PGRC_WELF','caste discrimination|religious discrimination|minority harassment'],
['Faculty shortage / quality','RB_FHR','faculty shortage|teacher shortage|faculty|lecturer|professor'],
['Infrastructure / labs / library','RB_INSP','lab|labs|laboratory|equipment|library|infrastructure|classroom'],
['Hostel / canteen / transport','PGRC_WELF','hostel|canteen|mess|transport'],
['Placement misrepresentation','RB_APPR','placement|recruiter|fake job offer|salary package'],
['Scholarship issue','PGRC_SCHOL','scholarship|stipend|reimbursement|financial aid'],
['Fake approval / affiliation claim','RB_APPR','fake approval|affiliation|recognition|approval'],
['Certificate / document withholding','PGRC_EXAM','certificate|documents withheld|transcript|degree certificate']];
function normalize(s){return ' '+String(s||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim()+' ';}
function classify(subject,description){const s=normalize(subject), d=normalize(description); const has=(t,k)=>t.includes(' '+k+' ');const ranked=rules.map(([category,department,words])=>{const hits=words.split('|').filter(k=>has(s,k)||has(d,k));return {category,department,hits,score:hits.reduce((n,k)=>n+(has(s,k)?2:1),0)};}).filter(r=>r.score).sort((a,b)=>b.score-a.score||a.category.localeCompare(b.category));const best=ranked[0];const gap=best?best.score-(ranked[1]?.score||0):0;const confidence=best?Math.min(90,30+10*best.score+5*gap):0;const safety=['ragging','hazing','sexual harassment','physical assault','death threat','immediate danger'].filter(k=>has(s,k)||has(d,k));return {category:best?.category||null,department:best?.department||null,hits:best?.hits||[],confidence,review:!best||confidence<65||gap<2,secondary:[...new Set(ranked.slice(1).map(r=>r.department).filter(x=>x!==best?.department))],urgent:safety.length>0,safety};}
return {classify};});

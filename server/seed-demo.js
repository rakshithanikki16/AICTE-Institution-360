'use strict';
// Development-only fictional dataset. Never use with real complaint records.
const config = require('./config');
if (config.env !== 'development' && !(config.env === 'production' && process.env.HOSTED_DEMO === 'true')) throw new Error('Development only.');
const db = require('./db');
const { routeComplaint } = require('./services/routing');
const { reevaluateAlerts } = require('./services/alerts');
const { audit } = require('./services/audit');
const { newId } = require('./lib/ids');
const institutions = db.prepare('SELECT id,name FROM institutions WHERE is_placeholder=1 AND id IN (\'PID-0001\',\'PID-0002\',\'PID-0003\',\'PID-0004\') ORDER BY id').all();
if (institutions.length !== 4) throw new Error('Expected four seeded placeholder institutions.');
if (db.prepare("SELECT COUNT(*) n FROM complaints WHERE id NOT LIKE 'DEMO-V2-%'").get().n) throw new Error('Non-demo complaints exist. Refusing to mix data.');
const scenarios = [
 ['Fee / refund issue','Delayed fee refund','A tuition fee refund is pending.'],
 ['Infrastructure / labs / library','Laboratory equipment unavailable','Laboratory equipment needs repair.'],
 ['Scholarship issue','Scholarship payment delayed','The scholarship reimbursement has not arrived.'],
 ['Examination / results','Result correction requested','The examination marksheet requires correction.'],
 ['Faculty shortage / quality','Faculty vacancy','A faculty vacancy has affected scheduled classes.'],
 ['Admission irregularity','Admission clarification','Admission approval and intake details need clarification.'],
 ['Hostel / canteen / transport','Hostel maintenance','Hostel facilities require maintenance.'],
 ['Certificate / document withholding','Certificate delay','The degree certificate has not been issued.'],
 ['Infrastructure / labs / library','Library access issue','Library access is limited and a fee refund is requested.'],
 ['Scholarship issue','Fee and scholarship discrepancy','Scholarship reimbursement and tuition fees need review.']
];
const insert = db.prepare(`INSERT INTO complaints (id,institution_id,institution_name,category,urgency,subject,description,complainant_type,complainant_name,complainant_email,confidential,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
const route = db.prepare(`INSERT INTO complaint_routes (id,complaint_id,bureau_id,department_id,reason,confidence,is_primary,origin) VALUES (?,?,?,?,?,?,?,?)`);
const stamp = ms => new Date(ms).toISOString().slice(0,19).replace('T',' ');
const now = Date.now();
const day = 86400000;
let added=0;
db.transaction(()=>{
 for(let i=0;i<250;i++){
  const id='DEMO-V2-'+String(i+1).padStart(4,'0');
  if(db.prepare('SELECT 1 FROM complaints WHERE id=?').get(id)) continue;
  const inst=institutions[(i*7+Math.floor(i/10))%4];
  const s=scenarios[(i*7+Math.floor(i/4))%scenarios.length];
  const age=i<45 ? i%20 : 30+(i*37)%330;
  const status=['Received','Under Review','Action Taken','Closed','Closed','Closed','Rejected','Closed'][ (i*3+Math.floor(i/7))%8 ];
  const created=now-age*day;
  const updated=Math.min(now,created+(1+i%15)*day);
  insert.run(id,inst.id,inst.name,s[0],i%5===0?'High':'Normal','[SYNTHETIC DEMO] '+s[1],'Fictional training record. '+s[2],'Student','Demo Student '+(i+1),'demo-'+(i+1)+'@example.invalid',i%7===0?1:0,status,stamp(created),stamp(updated));
  for(const r of routeComplaint({category:s[0],description:s[2]}).routes) route.run(newId('rte'),id,r.bureauId,r.departmentId,r.reason,r.confidence,r.isPrimary?1:0,r.origin);
  added++;
 }
 if(added){ audit({actorLabel:'Synthetic demo seed',event:'DEMO_DATA_SEEDED',target:'DEMO-V2',details:{count:added}}); reevaluateAlerts(); }
})();
console.log(`Added ${added} fictional complaints. Total demo records: ${db.prepare("SELECT COUNT(*) n FROM complaints WHERE id LIKE 'DEMO-V2-%'").get().n}. Existing accounts unchanged.`);


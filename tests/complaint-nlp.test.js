const test=require('node:test');const assert=require('node:assert/strict');const {classify}=require('../public/js/complaint-nlp');const {CATEGORY_ROUTES}=require('../server/config/routing');
test('scholarship suggestion matches configured routing',()=>{const r=classify('Scholarship stipend','Financial aid delayed');assert.equal(r.category,'Scholarship issue');assert.equal(r.department,CATEGORY_ROUTES[r.category].departmentId);assert.equal(r.review,false);});
test('unknown text requires review',()=>{assert.equal(classify('hello','unrelated').review,true);assert.equal(classify('hello','unrelated').category,null);});
test('whole words avoid lab substring',()=>assert.equal(classify('collaboration','').category,null));
test('safety phrases flag review of urgency',()=>assert.equal(classify('Ragging','').urgent,true));
test('ambiguous categories require review',()=>assert.equal(classify('refund scholarship','').review,true));

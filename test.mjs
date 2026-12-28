import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
const code=readFileSync(new URL('./index.html',import.meta.url),'utf8').split('<script>')[1].split('</script>')[0].split('\ninit()')[0]
await vm.runInNewContext(code+'\n(async()=>{'+"const events=[60,0,18].map(second=>({second,id:String(second),user:\"test\",result:\"fail\"}))\nassert.equal(detect(JSON.stringify(events)).length,1)\nassert.equal(detect(JSON.stringify([events[0],events[0],events[1]])).length,0)\nevents[0].second=61;assert.equal(detect(JSON.stringify(events)).length,0)\nassert.throws(()=>detect('{}'))" +'})()', {assert,crypto:globalThis.crypto,TextEncoder})
console.log('sentinel core tests passed')

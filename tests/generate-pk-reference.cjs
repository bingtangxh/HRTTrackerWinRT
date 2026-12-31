// Generates a runner that imports the original, unmodified Android Kotlin sources.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const cases = require('./pk-cases.cjs');
const directory = path.resolve(__dirname, '../artifacts/pk-reference');
fs.mkdirSync(directory, { recursive: true });
const number = value => /[.eE]/.test(String(value)) ? String(value) : String(value) + '.0';
const numbers = values => 'listOf<Double>(' + values.map(number).join(',') + ')';
const event = item => `DoseEvent(route=Route.${item.route},ester=Ester.${item.ester},timeH=${number(item.timeH)},doseMG=${number(item.doseMG)},extras=mapOf(${Object.entries(item.extras).map(([key, value]) => `DoseEvent.ExtraKey.${key} to ${number(value)}`).join(',')}))`;
if (process.argv[2] === 'merge') {
    const reference = JSON.parse(fs.readFileSync(path.join(directory, 'kotlin-results.json'), 'utf8').replace(/^\uFEFF/, ''));
    if (reference.length !== cases.length) throw Error('Missing Kotlin reference results');
    const android = process.argv[3];
    const files = ['DoseEvent.kt', 'Ester.kt', 'Route.kt', 'SublingualTier.kt', 'PKParameters.kt', 'PKParams.kt', 'ParameterResolver.kt', 'ThreeCompartmentModel.kt', 'SimulationEngine.kt'];
    const sourceHashes = Object.fromEntries(files.map(file => [file, crypto.createHash('sha256').update(fs.readFileSync(path.join(android, 'app/src/main/java/cn/naivetomcat/hrt_tracker/pk', file))).digest('hex')]));
    const fixture = {
        description: 'Results produced by the original Android Kotlin pk sources on the JVM; no translated reference formulas.',
        sourceHashes,
        cases: cases.map((item, i) => {
            if (reference[i].name !== item.name) throw Error('Kotlin result order mismatch');
            return { ...item, expected: reference[i].result };
        })
    };
    fs.writeFileSync(path.resolve(__dirname, 'fixtures/pk-reference.json'), JSON.stringify(fixture));
    console.log(`Generated ${cases.length} Kotlin reference cases`);
} else {
    const rows = cases.map(({ name, request: r }) => `Case(${JSON.stringify(name)},listOf(${r.events.map(event).join(',')}),${number(r.bodyWeightKG)},${number(r.startTimeH || 0)},${number(r.endTimeH || 0)},${r.numberOfSteps},${!Object.hasOwn(r, 'startTimeH')},${numbers(r.sampleHours)})`);
    const source = `import cn.naivetomcat.hrt_tracker.pk.*
data class Case(val name:String,val events:List<DoseEvent>,val weight:Double,val start:Double,val end:Double,val steps:Int,val auto:Boolean,val samples:List<Double>)
fun main() {
    val cases = listOf(\n${rows.join(',\n')}\n)
    println(cases.joinToString(prefix="[",postfix="]") { c ->
        val r = if(c.auto) SimulationEngine.runSimulation(c.events,c.weight,c.steps) else SimulationEngine(c.events,c.weight,c.start,c.end,c.steps).run()
        val times = r.timeH.joinToString(prefix="[",postfix="]")
        val values = r.concPGmL.joinToString(prefix="[",postfix="]")
        val samples = c.samples.joinToString(prefix="[",postfix="]") { r.concentration(it)?.toString() ?: "null" }
        "{\\"name\\":\\""+c.name+"\\",\\"result\\":{\\"timeH\\":"+times+",\\"concPGmL\\":"+values+",\\"auc\\":"+r.auc+",\\"samples\\":"+samples+"}}"
    })
}
`;
    fs.writeFileSync(path.join(directory, 'ReferenceMain.kt'), source);
    fs.mkdirSync(path.resolve(__dirname, 'fixtures'), { recursive: true });
}

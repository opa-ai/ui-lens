// Run with Bun from this directory. Playwright CLI owns the browser session.
import { mkdtemp, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const dir = import.meta.dir;
const temp = await mkdtemp(join(tmpdir(), 'ui-lens-eval-'));
const session = '-s=lens-eval-' + process.pid;
async function cli(...args: string[]) {
  const run = Bun.spawn(['bun', 'x', '@playwright/cli', session, ...args], {
    cwd: temp,
    stdout: 'pipe',
    stderr: 'inherit',
  });
  const output = await new Response(run.stdout).text();
  if ((await run.exited) || output.includes('### Error')) throw Error(output);
  return output;
}
try {
  const cases = (await Bun.file(join(dir, 'cases.jsonl')).text())
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  const entry = join(temp, 'entry.ts');
  await Bun.write(
    entry,
    'import { createUILens } from ' +
      JSON.stringify(join(dir, '../src/index.ts')) +
      '; window.lens = createUILens(); window.lens.start();'
  );
  const build = await Bun.build({
    entrypoints: [entry],
    format: 'iife',
    target: 'browser',
  });
  if (!build.success) throw Error(String(build.logs));
  const bundle = await build.outputs[0].text();
  await cli('open', 'about:blank');
  const css = await Bun.file(join(dir, 'fixtures/workspace.css')).text();
  // Generate the actual Playwright HTML reporter with a deterministic failed run.
  const reportRoot = join(temp, 'ci-report');
  await Bun.write(
    join(reportRoot, 'transfers.spec.ts'),
    Bun.file(join(dir, 'report-suite.txt'))
  );
  const testPkg = dirname(
    import.meta.resolve('@playwright/test/package.json').replace('file://', '')
  );
  await Bun.write(join(reportRoot, 'node_modules/@playwright/.keep'), '');
  await symlink(testPkg, join(reportRoot, 'node_modules/@playwright/test'));
  await Bun.write(
    join(reportRoot, 'playwright.config.cjs'),
    "module.exports={reporter:[['html',{open:'never',outputFolder:'report'}]],workers:1}"
  );
  const reporter = Bun.spawn(['node', join(testPkg, 'cli.js'), 'test'], {
    cwd: reportRoot,
    stdout: 'ignore',
    stderr: 'inherit',
  });
  if ((await reporter.exited) !== 1)
    throw Error('Expected the synthetic suite to have one failing assertion');
  const observations = [];
  const mismatches = [];
  for (const item of cases) {
    const html = await Bun.file(
      item.fixture === 'ci-report'
        ? join(reportRoot, 'report/index.html')
        : join(dir, 'fixtures', item.fixture + '.html')
    ).text();
    const script = `async page => {
      await page.setViewportSize({width:1280,height:800});
      await page.route('http://ui-lens.test/**', route => route.fulfill({contentType:'text/html',body:${JSON.stringify(html)}}));
      await page.route('**/workspace.css', route => route.fulfill({ contentType:'text/css', body:${JSON.stringify(css)} }));
      await page.goto('http://ui-lens.test/${item.fixture}');
      await page.addScriptTag({content:${JSON.stringify(bundle)}});
      if(${item.fixture === 'ci-report'}) {
        await page.getByText('reserves the requested quantity',{exact:false}).first().waitFor();
        await page.evaluate(()=>{const chat=document.createElement('aside');chat.dataset.uiLensIgnore='';chat.innerHTML='<textarea aria-label="Ask assistant"></textarea>';chat.style.cssText='position:fixed;bottom:0;right:0';document.body.append(chat)});
      }
      const {open,edit,click,select,hover}=${JSON.stringify(item.interaction)};
      if(open) await page.locator(open).click();
      if(edit) await page.locator(edit[0]).fill(edit[1]);
      if(click) await page.locator(click).click();
      if(select) await page.locator(select).evaluate(el=>{
        const range=document.createRange();range.selectNodeContents(el);
        const selection=getSelection();selection.removeAllRanges();selection.addRange(range);
        document.dispatchEvent(new Event('selectionchange'));
      });
      if(hover) await page.locator(hover).hover();
      const before=await page.evaluate(()=>window.lens.capture().interaction);
      await page.getByLabel('Ask assistant').fill(${JSON.stringify(item.question)});
      const snap=await page.evaluate(()=>window.lens.capture());
      if(JSON.stringify(before)!==JSON.stringify(snap.interaction)) throw Error('Interaction lost on assistant entry');
      if(select && snap.interaction?.selection?.text !== await page.locator(select).innerText()) throw Error('Selection mismatch');
      if(hover && (!snap.interaction?.pointer || snap.interaction.hoveredElement?.text !== await page.locator(hover).innerText())) throw Error('Pointer/hover mismatch');
      if(${JSON.stringify(process.env.UI_LENS_PREVIEW_DIR || '')}) await page.screenshot({path:${JSON.stringify(join(process.env.UI_LENS_PREVIEW_DIR || temp, item.id + '.png'))}});
      return snap;
    }`;
    const path = join(temp, 'capture.js');
    await Bun.write(path, script);
    const output = await cli('run-code', '--filename=' + path);
    const snapshot = JSON.parse(
      output.split('### Result\n')[1].split('\n### ')[0]
    );
    for (const secret of item.forbidden)
      if (JSON.stringify(snapshot).includes(secret))
        throw Error(item.id + ' leaked excluded text');
    if (
      (!snapshot.content.includes('|') && item.fixture !== 'ci-report') ||
      snapshot.truncated
    )
      throw Error(item.id + ' incomplete table capture');
    for (const phrase of item.captureExpectations?.present ?? []) {
      if (!snapshot.content.includes(phrase))
        mismatches.push({ id: item.id, missing: phrase });
    }
    for (const phrase of item.captureExpectations?.absent ?? []) {
      if (snapshot.content.includes(phrase))
        mismatches.push({ id: item.id, unexpected: phrase });
    }
    observations.push(
      JSON.stringify({ id: item.id, question: item.question, snapshot })
    );
  }
  await Bun.write(
    join(dir, 'observations.jsonl'),
    observations.join('\n') + '\n'
  );
  await Bun.write(
    join(dir, 'capture-mismatches.json'),
    JSON.stringify(mismatches, null, 2) + '\n'
  );
  console.log(mismatches);
  console.log('Captured ' + observations.length + ' cases');
} finally {
  try {
    await cli('close');
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

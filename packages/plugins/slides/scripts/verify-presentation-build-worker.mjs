import { Worker } from 'node:worker_threads';
import path from 'node:path';
import process from 'node:process';
import { clearTimeout, setTimeout } from 'node:timers';
import JSZip from 'jszip';

const PROTOCOL_VERSION = 6;

const workerPath = path.resolve(process.argv[2] ?? '');
if (!process.argv[2]) {
  throw new Error('Slides presentation build worker path is required.');
}

const worker = new Worker(workerPath, { name: 'slides-build-worker-smoke' });
let requestSequence = 0;

function nextRequestId() {
  requestSequence += 1;
  return `artifact-smoke-${requestSequence}`;
}

function waitForMessage(predicate, timeoutMs = 15_000) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      cleanup();
      reject(new Error(`Slides presentation build worker smoke exceeded ${timeoutMs}ms.`));
    }, timeoutMs);
    const onMessage = message => {
      if (!predicate(message)) return;
      cleanup();
      resolve(message);
    };
    const onError = error => {
      cleanup();
      reject(error);
    };
    const onExit = code => {
      cleanup();
      reject(new Error(`Slides presentation build worker exited early (${code}).`));
    };
    const cleanup = () => {
      clearTimeout(timeout);
      worker.off('message', onMessage);
      worker.off('error', onError);
      worker.off('exit', onExit);
    };
    worker.on('message', onMessage);
    worker.on('error', onError);
    worker.on('exit', onExit);
  });
}

async function typecheck(source) {
  const requestId = nextRequestId();
  const responsePromise = waitForMessage(
    message => message?.requestId === requestId,
  );
  worker.postMessage({
    protocolVersion: PROTOCOL_VERSION,
    type: 'typecheck',
    requestId,
    source,
  });
  return responsePromise;
}

async function compileCompose(payload) {
  const requestId = nextRequestId();
  const responsePromise = waitForMessage(
    message => message?.requestId === requestId,
  );
  worker.postMessage({
    protocolVersion: PROTOCOL_VERSION,
    type: 'compile_compose',
    requestId,
    payload,
  });
  return responsePromise;
}

async function materialize(deckSpec, shapeTextAutofit = deckSpec.slides.map(() => [])) {
  const requestId = nextRequestId();
  const responsePromise = waitForMessage(
    message => message?.requestId === requestId,
    30_000,
  );
  worker.postMessage({
    protocolVersion: PROTOCOL_VERSION,
    type: 'materialize',
    requestId,
    deckSpec,
    // 冒烟用例不含图片；图片表为空即可。
    images: [],
    svgAssets: [],
    svgFallbacks: [],
    shapeTextAutofit,
  });
  return responsePromise;
}

try {
  const ready = await waitForMessage(message => message?.type === 'ready');
  if (ready.protocolVersion !== PROTOCOL_VERSION) {
    throw new Error('Slides presentation build worker smoke received the wrong protocol version.');
  }
  const valid = await typecheck('compose({ title: "Artifact smoke", slides: [] });');
  if (valid.type !== 'typecheck_result' || valid.result?.ok !== true) {
    throw new Error('Slides presentation build worker rejected valid deck.js source.');
  }
  const invalid = await typecheck('missingSlidesGlobal();');
  if (
    invalid.type !== 'typecheck_result'
    || invalid.result?.ok !== false
    || !invalid.result.records?.some(record => record.code === 2304)
  ) {
    throw new Error('Slides presentation build worker did not report invalid deck.js source.');
  }
  // 在真实 Worker 制品中执行数字格式准入，避免开发环境可解析的子入口掩盖漏打包。
  const chart = {
    _type: 'Chart', chartType: 'bar', width: 4, height: 2,
    categories: ['A', 'B'], series: [{ name: 'Sales', labels: ['A', 'B'], values: [1234.5, 6789.25] }],
    valueAxis: { numberFormat: '#,##0.0' },
  };
  const compiled = await compileCompose({
    title: 'Artifact layout smoke',
    slides: [{
      _type: 'Slide',
      children: [{
        _type: 'Text',
        content: [
          { text: 'Packaged rich text ', style: { bold: true, color: '#A13456' } },
          { formula: 'E=mc^2', style: { fontSize: 12 } },
        ],
        width: 4, height: 0.5,
      }, {
        _type: 'Table', width: 4,
        headers: ['Method', 'Mean'], rows: [['Exact', '5.1111'], ['Sensitivity', '4.8500']],
      }, chart],
    }],
  });
  if (
    compiled.type !== 'compile_compose_result'
    || compiled.result?.ok !== true
    || compiled.result.input?.slides?.[0]?.elements?.[0]?.type !== 'text'
    || compiled.result.input.slides[0].elements[0].textWrap !== 'word'
    || compiled.result.input.slides[0].elements[0].content?.[0]?.style?.bold !== true
    || compiled.result.input.slides[0].elements[0].content?.[1]?.formula?.display !== 'inline'
    || !(compiled.result.input.slides[0].elements[1].position.h > 0)
    || compiled.result.input.slides[0].elements[2].type !== 'chart'
    || compiled.result.input.slides[0].elements[2].valueAxis?.numberFormat !== '#,##0.0'
  ) {
    throw new Error('Slides presentation build worker did not compile packaged Yoga layout.');
  }
  const [textElement, tableElement, chartElement] = compiled.result.input.slides[0].elements;
  // compose 返回 DirectComposeInput；物化接收 DeckSpec，图表数据在后者的 data 字段中。
  const chartSpec = {
    type: 'chart', position: chartElement.position, chartType: chartElement.chartType,
    data: { categories: chartElement.categories, series: chartElement.series },
    valueAxis: chartElement.valueAxis,
  };
  const tableMaterialized = await materialize({
    title: compiled.result.input.title,
    slides: [{ slideNumber: 1, spec: { type: 'structured', elements: [textElement, tableElement, chartSpec] } }],
  });
  if (tableMaterialized.type !== 'materialize_result') throw new Error('Packaged table materialization failed.');
  const tableZip = await JSZip.loadAsync(tableMaterialized.buffer);
  const tableXml = await tableZip.file('ppt/slides/slide1.xml')?.async('text');
  if (!tableXml?.includes('5.1111') || !tableXml.includes('A13456')
    || !/<a14:m(?:\s|>)/u.test(tableXml) || tableXml.includes('<a:tr h="0"')) {
    throw new Error(`Packaged compose/materialize roundtrip failed: ${JSON.stringify({
      tableValue: tableXml?.includes('5.1111'), richColor: tableXml?.includes('A13456'),
      inlineFormula: /<a14:m(?:\s|>)/u.test(tableXml ?? ''), zeroRow: tableXml?.includes('<a:tr h="0"'),
    })}`);
  }
  const chartFile = Object.values(tableZip.files).find(file => /^ppt\/charts\/chart\d+\.xml$/u.test(file.name));
  const chartXml = await chartFile?.async('text');
  if (!chartXml?.includes('formatCode="#,##0.0"') || !chartXml.includes('1234.5')) {
    throw new Error('Packaged chart materialization did not preserve number formatting and data.');
  }
  const invalidChart = await compileCompose({
    title: 'Unsupported chart format smoke',
    slides: [{ _type: 'Slide', children: [{ ...chart, valueAxis: { numberFormat: '0.0E+00' } }] }],
  });
  if (invalidChart.type !== 'compile_compose_result'
    || invalidChart.result?.ok !== false
    || invalidChart.result.kind !== 'compose_contract'
    || !invalidChart.result.message?.includes('numberFormat')) {
    throw new Error('Packaged chart admission did not reject unsupported number formats.');
  }
  // 真实 Worker 只能使用 Host 传来的缩字标量，不能加载字体服务。
  const autofit = await materialize({
    title: 'Shape autofit artifact smoke', slides: [{ slideNumber: 1, spec: { type: 'freeform', elements: [{
      type: 'shape', geometry: 'rect', position: { x: 1, y: 1, w: 2, h: 0.5 },
      content: 'Synthetic shape text', style: { fontSize: 24 },
    }] } }],
  }, [[{ fontScale: 0.55, lineSpacingReduction: 0.09 }]]);
  if (autofit.type !== 'materialize_result') throw new Error('Packaged shape autofit materialization failed.');
  const autofitZip = await JSZip.loadAsync(autofit.buffer);
  const autofitXml = await autofitZip.file('ppt/slides/slide1.xml')?.async('text');
  if (!autofitXml?.includes('<a:normAutofit fontScale="55000" lnSpcReduction="9000"/>')) {
    throw new Error('Packaged Worker did not preserve the prepared shape text scale.');
  }
  const unsupportedFormula = await materialize({
    title: 'Unsupported formula smoke',
    slides: [{
      slideNumber: 1,
      spec: {
        type: 'freeform',
        elements: [{
          type: 'formula',
          position: { x: 1, y: 1, w: 4, h: 1 },
          source: {
            latex: String.raw`\unknown{x}`,
            display: 'block',
            profileVersion: 1,
            fontSize: 28,
            color: '#173B57',
            align: 'center',
            altText: '不支持的公式',
          },
        }],
      },
    }],
  });
  if (
    unsupportedFormula.type !== 'failure'
    || unsupportedFormula.failure?.kind !== 'formula'
    || unsupportedFormula.failure.code !== 'slides.formula.unsupported_syntax'
  ) {
    throw new Error('Slides presentation build worker did not preserve formula failure facts.');
  }
  const materialized = await materialize({
    title: 'Artifact PPTX smoke',
    layout: '16x9',
    slides: [{
      slideNumber: 1,
      spec: {
        type: 'freeform',
        elements: [
          {
            type: 'text',
            position: { x: 1, y: 1, w: 8, h: 1 },
            content: [
              { text: 'PptxGenJS, JSZip and inline formula ' },
              {
                formula: {
                  latex: 'E=mc^2',
                  display: 'inline',
                  profileVersion: 1,
                  fontSize: 24,
                  color: '#173B57',
                  align: 'center',
                  altText: '质能方程',
                },
              },
              { text: ' run in the packaged build worker.' },
            ],
          },
          {
            type: 'formula',
            position: { x: 1, y: 2.2, w: 8, h: 1.5 },
            source: {
              latex: String.raw`\frac{-b \pm \sqrt{b^2-4ac}}{2a}`,
              display: 'block',
              profileVersion: 1,
              fontSize: 30,
              color: '#173B57',
              align: 'center',
              altText: '一元二次方程求根公式',
            },
          },
        ],
      },
    }],
  });
  if (materialized.type !== 'materialize_result' || !(materialized.buffer instanceof ArrayBuffer)) {
    throw new Error('Slides presentation build worker did not return a transferable PPTX buffer.');
  }
  const zip = await JSZip.loadAsync(materialized.buffer);
  const slideFile = zip.file('ppt/slides/slide1.xml');
  if (!slideFile) {
    throw new Error('Slides presentation build worker returned an invalid PPTX package.');
  }
  const slideXml = await slideFile.async('text');
  if (
    !slideXml.includes('<a14:m>')
    || !slideXml.includes('<m:oMath>')
    || slideXml.includes('LINNYA_FORMULA_')
  ) {
    throw new Error('Slides presentation build worker did not preserve native formulas.');
  }
  process.stdout.write('Slides presentation build worker artifact smoke passed.\n');
} finally {
  await worker.terminate();
}

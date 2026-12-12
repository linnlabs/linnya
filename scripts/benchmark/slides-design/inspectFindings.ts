import { z } from 'zod';

// 基准只读取统计所需的字段，落盘保留 CLI 原文，避免丢失 message 等逐条诊断信息。
const metricsSchema = z.object({
  findingSummary: z.object({ p0Count: z.number(), p1Count: z.number(), p2Count: z.number() }),
  findings: z.array(z.object({ code: z.string() })),
});

export function inspectFindings(stdout: string) {
  const line = stdout.split('\n').find(candidate => candidate.startsWith('{"kind"'));
  if (!line) throw new Error('inspect returned no report');
  const report = metricsSchema.parse(JSON.parse(line));
  return {
    report: line,
    findings: {
      p0: report.findingSummary.p0Count,
      p1: report.findingSummary.p1Count,
      p2: report.findingSummary.p2Count,
      fontFloor: report.findings.filter(finding => finding.code === 'font_size_below_floor').length,
    },
  };
}

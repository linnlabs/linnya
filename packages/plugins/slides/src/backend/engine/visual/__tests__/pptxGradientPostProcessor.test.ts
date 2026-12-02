import { DOMParser } from '@xmldom/xmldom';
import JSZip from 'jszip';
import { describe, expect, it, vi } from 'vitest';
import {
  createGradientFillMarker,

} from '../pptxGradientPostProcessor.js';

import { PptxPackageSanitizer } from '../../pptx/PptxPackageSanitizer';

function makeZip(markerPrefix: string): JSZip {
  const marker = createGradientFillMarker({
    type: 'linear',
    angle: 135,
    stops: [
      { color: '#101820', position: 0 },
      { color: '#F97316', position: 1 },
    ],
  }).replace('linnya-gradient:', markerPrefix);
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>');
  zip.file('ppt/slides/slide1.xml', [
    '<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">',
    '<p:cSld><p:spTree>',
    `<p:sp><p:nvSpPr><p:cNvPr id="2" name="${marker}"/></p:nvSpPr><p:spPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></p:spPr></p:sp>`,
    '<p:sp><p:nvSpPr><p:cNvPr id="3" name="plain shape"/></p:nvSpPr><p:spPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></p:spPr></p:sp>',
    '</p:spTree></p:cSld></p:sld>',
  ].join(''));
  return zip;
}

describe('pptxGradientPostProcessor', () => {
  it.each(['linnya-gradient:', 'linnya-gradient&#58;', '&#x6c;innya-gradient:'])(
    'restores native OOXML gradient fills for the marker %s',
    async markerPrefix => {
      const output = await new PptxPackageSanitizer().finishGeneratedPackage(makeZip(markerPrefix), {});
      const zip = await JSZip.loadAsync(output);
      const xml = await zip.file('ppt/slides/slide1.xml')!.async('text');
      expect(xml).toContain('<a:gradFill rotWithShape="1">');
      expect(xml).toContain('<a:srgbClr val="101820"/>');
      expect(xml).toContain('<a:srgbClr val="F97316"/>');
      expect(xml).toContain('<a:lin ang="8100000" scaled="1"/>');
      expect(xml).toContain('name="Linnya Gradient Shape"');

      const plainShapeStart = xml.indexOf('name="plain shape"');
      const plainShapeXml = xml.slice(plainShapeStart);
      expect(plainShapeXml).toContain('<a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill>');
    },
  );

  it('skips XML parsing for an unmarked page alongside a legacy gradient page', async () => {
    const zip = makeZip('linnya-gradient:');
    const plainPage = '<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld name="本期报告"/></p:sld>';
    zip.file('ppt/slides/slide2.xml', plainPage);
    const parse = vi.spyOn(DOMParser.prototype, 'parseFromString');
    try {
      const output = await new PptxPackageSanitizer().finishGeneratedPackage(zip, {});
      const saved = await JSZip.loadAsync(output);
      expect(parse).not.toHaveBeenCalledWith(plainPage, 'application/xml');
      expect(await saved.file('ppt/slides/slide2.xml')!.async('text')).toBe(plainPage);
    } finally {
      parse.mockRestore();
    }
  });
});

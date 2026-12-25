import { getSession } from './api';

// Rasterize one page at a time: Chinese fonts follow the browser, while long
// statements never require a single canvas tall enough to exceed browser limits.
export async function downloadPdf(html: string, filename: string, format: 'pdf' | 'png' = 'pdf') {
  const token = getSession()?.accessToken;
  if (!token) throw new Error('请重新登录');
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import('html2canvas'), import('jspdf')]);
  const frame = document.createElement('iframe');
  frame.title = '账单PDF导出';
  frame.setAttribute('sandbox', 'allow-same-origin');
  frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:794px;height:1123px;border:0;pointer-events:none';
  document.body.append(frame);
  try {
    await new Promise<void>((resolve, reject) => { frame.onload = () => resolve(); frame.onerror = () => reject(new Error('账单文档读取失败')); frame.srcdoc = html; });
    const doc = frame.contentDocument!;
    const style = doc.createElement('style');
    style.textContent = 'html,body{margin:0;padding:0;width:794px;background:white}body{box-sizing:border-box;padding:20px}.bill-scroll{overflow:visible!important}img{max-height:440px!important;max-width:650px!important}*{box-sizing:border-box}';
    doc.head.append(style);
    await doc.fonts.ready;
    await Promise.all([...doc.images].map(image => image.decode()));
    const height = Math.ceil(doc.body.scrollHeight), pageHeight = 1040;
    const rootTop = doc.body.getBoundingClientRect().top;
    const blocks = [...doc.body.querySelectorAll('tr,p,h1,h2,h3,img,.statement-period,.statement-order-heading,.statement-step-label')].map(element => {
      const rect = element.getBoundingClientRect();
      // Keep an order heading with its first product row when both fit a page.
      const row = element.matches('.statement-order-heading') ? element.nextElementSibling?.querySelector('tbody tr') : null;
      const proof = element.matches('.statement-step-label')
        ? element.parentElement?.querySelector('img') ?? element.nextElementSibling : null;
      const bottom = (row ?? proof)?.getBoundingClientRect().bottom ?? rect.bottom;
      return { top: rect.top - rootTop, bottom: bottom - rect.top < pageHeight ? bottom - rootTop : rect.bottom - rootTop };
    });
    const pdf = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
    let top = 0, page = 0;
    while (top < height) {
      let end = Math.min(height, top + pageHeight);
      const crossing = blocks.filter(block => block.top < end && block.bottom > end && block.top > top + 30);
      if (crossing.length) end = Math.floor(Math.min(...crossing.map(block => block.top)));
      if (end <= top) throw new Error('账单分页失败，请使用打印导出');
      const canvas = await html2canvas(doc.body, { width: 794, height: end - top, x: 0, y: top,
        scale: 1.5, backgroundColor: '#ffffff', logging: false, windowWidth: 794, windowHeight: 1123 });
      if (getSession()?.accessToken !== token) throw new Error('登录身份已变化，请重新打开单据');
      if (format === 'png') {
        const blob = await new Promise<Blob>((resolve,reject)=>canvas.toBlob(value=>value ? resolve(value) : reject(new Error('图片生成失败')), 'image/png'));
        const url = URL.createObjectURL(blob);
        try { const link = document.createElement('a'); link.href = url; link.download = filename.replace(/[\\/:*?"<>|]/g, '-') + '-' + (++page) + '.png'; link.click(); }
        finally { setTimeout(()=>URL.revokeObjectURL(url),1000); }
      } else {
        if (page++) pdf.addPage();
        pdf.addImage(canvas.toDataURL('image/jpeg', 0.82), 'JPEG', 10, 10, 190, (end - top) * 190 / 794);
      }
      canvas.width = canvas.height = 0;
      top = end;
    }
    if (getSession()?.accessToken !== token) throw new Error('登录身份已变化，请重新打开账单');
    if (format === 'pdf') pdf.save(filename.replace(/[\\/:*?"<>|]/g, '-') + '.pdf');
  } finally { frame.remove(); }
}

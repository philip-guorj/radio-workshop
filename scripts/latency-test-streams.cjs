// 测试用最小流服务：提供 快 / 慢 / 立即失败 三类端点，并放开 CORS
const http = require('http');
const PORT = parseInt(process.argv[2] || '8125', 10);

const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  // 允许跨端口访问（本测试同源，仅保险）
  res.setHeader('Access-Control-Allow-Origin', '*');

  if (url.indexOf('/fast') === 0) {
    // 立即返回音频流头
    res.writeHead(200, { 'Content-Type': 'audio/mpeg' });
    res.end(Buffer.alloc(64));
    return;
  }
  if (url.indexOf('/slow') === 0) {
    // 延迟 600ms 才回头
    setTimeout(() => {
      res.writeHead(200, { 'Content-Type': 'audio/mpeg' });
      res.end(Buffer.alloc(64));
    }, 600);
    return;
  }
  if (url.indexOf('/dead') === 0) {
    req.destroy();   // 直接断连，模拟死链
    return;
  }
  res.writeHead(404); res.end('nope');
});
server.listen(PORT, '127.0.0.1', () => console.log('test-stream server on ' + PORT));

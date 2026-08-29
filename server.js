const app = require('./app');

// 默认只监听 127.0.0.1，可用 HOST/PORT 环境变量覆盖
const HOST = process.env.HOST || '127.0.0.1';
const PORT = parseInt(process.env.PORT, 10) || 18777;

app.listen(PORT, HOST, () => {
  console.log(`服务器已启动: http://${HOST}:${PORT}`);
});

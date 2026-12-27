export default [
  {
    context: ['/api'],
    target: process.env.API_URL ?? 'http://localhost:3000',
    secure: false,
    // Keeps the browser's Host header, which the API compares with Origin (CSRF check).
    changeOrigin: false,
  },
];

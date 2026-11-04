const fs = require('node:fs');
const path = require('node:path');

// A self-contained page that can be opened, copied or shared without a server.
const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, 'style.css'), 'utf8');
const js = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');
const output = path.resolve(__dirname, '../../wukong.html');
const bundled = html
  .replace('  <link rel="stylesheet" href="./style.css" />', () => `  <style>\n${css}\n  </style>`)
  .replace('  <script src="./app.js" defer></script>', '')
  .replace('</body>', () => `  <script>\n${js}\n  </script>\n</body>`);

fs.writeFileSync(output, bundled, 'utf8');
console.log(`Standalone webpage: ${output}`);

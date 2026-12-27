'use strict';

const { createApp } = require('./src/app');

async function main() {
  const { app, config } = await createApp();
  const port = Number(process.env.PORT || config.port || 3000);
  app.listen(port, () => {
    console.log(`repozitorium.hu listening on ${port} (preview=${config.previewMode})`);
  });
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = { createApp };

'use strict';

// Hosting adapter for CloudLinux/Phusion Passenger on GoDaddy.
// Passenger loads the startup file with require(), so require.main !== module and
// app.js (which only listens when run directly) would never start. This file starts it.
const { createApp } = require('./src/app');

createApp().then(({ app, config }) => {
  const port = Number(process.env.PORT || config.port || 3000);
  app.listen(port, () => {
    console.log(`repozitorium.hu listening on ${port} (preview=${config.previewMode})`);
  });
}).catch((err) => {
  console.error(err);
  process.exit(1);
});

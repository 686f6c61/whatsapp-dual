const { app } = require('electron');

app.setPath('userData', process.env.WHATSAPP_DUAL_E2E_USER_DATA);
require('../../src/main/main.js');

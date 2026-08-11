// Ponto de entrada para rodar o servidor localmente (fora do Netlify).
// Em produção no Netlify, quem serve a API é netlify/functions/api.js —
// este arquivo não é usado lá (o site estático é servido diretamente pelo Netlify).
const path = require('path');
const express = require('express');
const app = require('./app');

const PORT = process.env.PORT || 3000;

app.use(express.static(path.join(__dirname, 'public')));

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Servidor rodando em http://localhost:${PORT}`);
});

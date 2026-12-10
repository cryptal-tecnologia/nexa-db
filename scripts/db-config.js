const sslMode = (process.env.PGSSLMODE || 'require').toLowerCase();

module.exports = {
  ssl: sslMode === 'disable' ? false : { rejectUnauthorized: false },
};

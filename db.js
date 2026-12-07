const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const databasePath = path.resolve(__dirname, process.env.DB_PATH || 'data/mailsense.sqlite');
fs.mkdirSync(path.dirname(databasePath), { recursive: true });

const database = new Database(databasePath);
database.pragma('foreign_keys = ON');
database.pragma('journal_mode = WAL');
database.exec(fs.readFileSync(path.join(__dirname, 'databases.sql'), 'utf8'));

function execute(sql, params = []) {
  const statement = database.prepare(sql);
  if (/^\s*(SELECT|PRAGMA)\b/i.test(sql)) {
    return [statement.all(...params)];
  }

  const result = statement.run(...params);
  return [{ ...result, insertId: Number(result.lastInsertRowid) }];
}

module.exports = { execute, close: () => database.close() };

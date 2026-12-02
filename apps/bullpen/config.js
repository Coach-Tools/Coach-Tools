// Supabase project for Coach Tools.
// The key below is the PUBLIC (anon) key: it is meant to be in app code. What each signed-in
// coach can read or change is enforced by row-level security in the database, not by this key.
// Never put the service_role key or the database password in this file.
export const CONFIG = {
  supabaseUrl: 'https://cypryodxjfxgfhqqcweq.supabase.co',
  supabaseKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImN5cHJ5b2R4amZ4Z2ZocXFjd2VxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYyMjgwMTgsImV4cCI6MjExMTgwNDAxOH0.7kuzjvckYKrsm9iO0DTiJiG-0Lmh9Xw8UK7PpxXX-S4',
  historyDays: 365,
};

try {
  process.loadEnvFile();
} catch {
  // CI provides the variables directly
}
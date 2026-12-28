// Headless Chromium on macOS opens a native menu on ArrowDown and does
// not change a closed select on End. Keep the keyboard path on Linux CI.
export async function chooseMode(select, mode) {
  if (process.platform === 'darwin') await select.selectOption(mode);
  else await select.press(mode === 'semantic' ? 'End' : 'ArrowDown');
}

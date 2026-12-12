function configureRendererMemory(commandLine) {
  if (commandLine.hasSwitch("js-flags")) return;
  commandLine.appendSwitch("js-flags", "--max-semi-space-size=4 --heap-growing-percent=20");
}

module.exports = { configureRendererMemory };

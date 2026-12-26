/* How long a run keeps the processor busy (ms), whatever else the computer does meanwhile. */
export const cpuTime = (run: () => unknown) => {
  const before = process.cpuUsage()
  run()
  const { user, system } = process.cpuUsage(before)
  return (user + system) / 1000
}

/** How to call a command, which depends on whether it was installed as a package or runs from its folder. */
export const packaged = () => process.env.LOCALNET3D_PACKAGE === "1";
export const how = (command: string, quiet = false) => (packaged() ? `sudo localnet3d ${command}` : command === "start" ? "npm start" : `npm run ${quiet ? "-s " : ""}${command.replace(/^(\S+) (.+)$/, "$1 -- $2")}`);

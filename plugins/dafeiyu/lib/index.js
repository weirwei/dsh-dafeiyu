// Host half of dsh-dafeiyu's root row (the mobile chat UI): nothing to do. The package is a plugin row only so the
// host serves its browser bundle (client/client.js) through the client module system.
export const name = 'mobile-chat'
export const inject = []
export function apply() {}
export default { name, inject, apply }

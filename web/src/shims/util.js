// Browser stand-in for Node's "util": @tensorflow-models/speech-commands imports promisify from it.
export function promisify(fn) {
  return (...args) =>
    new Promise((resolve, reject) => fn(...args, (err, value) => (err ? reject(err) : resolve(value))));
}
export default { promisify };

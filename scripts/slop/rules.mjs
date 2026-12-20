/** ESLint rules wubl needs that no plugin has. */

const isEmptyFunction = (node) =>
  /^(Arrow)?FunctionExpression$/.test(node?.type ?? '') && node.body.type === 'BlockStatement' && node.body.body.length === 0;

const silentCatch = {
  meta: {
    type: 'problem',
    schema: [],
    messages: { silent: 'This .catch() hides every failure. Handle or report it, or say inside the braces why it is safe to drop.' },
  },
  create: (context) => ({
    'CallExpression[callee.property.name="catch"]'(node) {
      const [handler] = node.arguments;
      if (isEmptyFunction(handler) && context.sourceCode.getCommentsInside(handler.body).length === 0) {
        context.report({ node: handler, messageId: 'silent' });
      }
    },
  }),
};

export default { rules: { 'silent-catch': silentCatch } };

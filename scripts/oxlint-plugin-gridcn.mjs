// Local oxlint rules for the shipped registry source. `oxlint --fix` applies their fixes.

const hasUndefined = (type) =>
  type.type === "TSUndefinedKeyword" ||
  type.type === "TSUnknownKeyword" ||
  type.type === "TSAnyKeyword" ||
  (type.type === "TSUnionType" && type.types.some(hasUndefined));

const needsParens = (type) =>
  type.type === "TSFunctionType" || type.type === "TSConstructorType" || type.type === "TSConditionalType";

/** A consumer with `exactOptionalPropertyTypes` can pass `undefined` to every optional property the registry declares. */
const optionalUndefined = {
  meta: {
    type: "problem",
    fixable: "code",
    docs: { description: "Optional properties in shipped source accept `undefined` (`x?: T | undefined`)." },
    messages: { missing: "Add `| undefined` to the optional property `{{name}}`: consumers with exactOptionalPropertyTypes pass undefined." },
  },
  create(context) {
    const check = (node, key, annotation) => {
      const type = annotation?.typeAnnotation;
      if (!type || hasUndefined(type)) return;
      const text = context.sourceCode.getText(type);
      const wrapped = needsParens(type) && !/^\(.*\)$/s.test(text) ? `(${text})` : text;
      context.report({
        node: type,
        messageId: "missing",
        data: { name: key ? context.sourceCode.getText(key) : "parameter" },
        fix: (fixer) => fixer.replaceText(type, `${wrapped} | undefined`),
      });
    };
    return {
      TSPropertySignature(node) {
        if (node.optional) check(node, node.key, node.typeAnnotation);
      },
      PropertyDefinition(node) {
        if (node.optional) check(node, node.key, node.typeAnnotation);
      },
      TSParameterProperty(node) {
        const param = node.parameter;
        if (param.optional) check(node, param, param.typeAnnotation);
      },
    };
  },
};

export default {
  meta: { name: "gridcn" },
  rules: { "optional-undefined": optionalUndefined },
};

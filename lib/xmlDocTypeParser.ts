type DoctypeKind = "PUBLIC" | "SYSTEM" | "UNKNOWN";

export interface ParsedDoctype {
	raw: string;
	name: string | undefined; // e.g. "article"
	kind: DoctypeKind; // PUBLIC | SYSTEM | UNKNOWN
	publicId?: string; // e.g. -//OASIS//DTD DocBook XML V4.5//EN
	systemId?: string; // e.g. http://.../docbookx.dtd
	internalSubset?: string; // everything between [ ... ], if present
}

/**
 * Find the bracket opening the internal subset, ignoring brackets inside quoted identifiers.
 */
function findSubsetStart(doctype: string): number {
	for (const match of doctype.matchAll(/"[^"]*"|'[^']*'|\[/g)) {
		if (match[0] === "[") {
			return match.index;
		}
	}
	return -1;
}

/**
 * Parse the string provided by `sax`'s `ondoctype` callback.
 *
 * Examples of input:
 *  - "article PUBLIC '-//OASIS//DTD DocBook XML V4.5//EN' 'http://.../docbookx.dtd'"
 *  - "svg SYSTEM 'http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd'"
 *  - "plist SYSTEM \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\""
 *  - "root [ <!ENTITY ...> ]"
 */
export function parseDoctype(raw: string): ParsedDoctype {
	const normalized = raw.replace(/\s+/g, " ").trim();

	// Extract internal subset, if any: "... [ ... ]"
	let internalSubset: string | undefined;
	let head = normalized;
	const subsetStart = findSubsetStart(normalized);
	if (subsetStart !== -1 && normalized.endsWith("]")) {
		head = normalized.slice(0, subsetStart).trim();
		internalSubset = normalized.slice(subsetStart + 1, -1).trim();
	}

	// name is first token (DOCTYPE root name)
	const nameMatch = /^([^\s]+)\b/.exec(head);
	const name = nameMatch?.[1];

	// Capture quoted ids
	// PUBLIC "pubid" "sysid" OR SYSTEM "sysid"
	const publicRe =
		/\bPUBLIC\s+(?:'([^']*)'|"([^"]*)")\s+(?:'([^']*)'|"([^"]*)")/i;
	const systemRe = /\bSYSTEM\s+(?:'([^']*)'|"([^"]*)")/i;

	const publicMatch = publicRe.exec(head);
	if (publicMatch) {
		const publicId = publicMatch[1] ?? publicMatch[2] ?? "";
		const systemId = publicMatch[3] ?? publicMatch[4] ?? "";
		return { raw, name, kind: "PUBLIC", publicId, systemId, internalSubset };
	}

	const systemMatch = systemRe.exec(head);
	if (systemMatch) {
		const systemId = systemMatch[1] ?? systemMatch[2] ?? "";
		return { raw, name, kind: "SYSTEM", systemId, internalSubset };
	}

	return { raw, name, kind: "UNKNOWN", internalSubset };
}

/**
 * Decode numeric character references, e.g. `&#103;` or `&#x67;`.
 */
function decodeCharacterReferences(value: string): string {
	return value.replace(
		/&#(?:x([0-9a-fA-F]+)|([0-9]+));/g,
		(reference, hexadecimal, decimal) => {
			const codePoint = hexadecimal
				? Number.parseInt(hexadecimal, 16)
				: Number.parseInt(decimal, 10);
			return codePoint <= 0x10ffff
				? String.fromCodePoint(codePoint)
				: reference;
		},
	);
}

/**
 * Extract the general entities declared in a DOCTYPE internal subset,
 * e.g. `<!ENTITY ns_svg "http://www.w3.org/2000/svg">`.
 * The value of an external entity is undefined. Parameter entities are ignored.
 */
export function parseEntities(
	internalSubset: string,
): Map<string, string | undefined> {
	const entities = new Map<string, string | undefined>();
	let declaration: string[] = [];
	// Quoted literals are a single token, as these may contain markup
	for (const [token] of internalSubset.matchAll(
		/"[^"]*"|'[^']*'|[<>]|[^\s"'<>]+/g,
	)) {
		if (token === "<") {
			declaration = [];
		} else if (token !== ">") {
			declaration.push(token);
		} else {
			const [keyword, name, value] = declaration;
			// The first declaration of an entity is binding
			if (
				keyword === "!ENTITY" &&
				value &&
				name !== "%" &&
				!entities.has(name)
			) {
				entities.set(
					name,
					/^["']/.test(value)
						? decodeCharacterReferences(value.slice(1, -1))
						: undefined,
				);
			}
			declaration = [];
		}
	}
	return entities;
}

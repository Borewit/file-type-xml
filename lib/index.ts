import sax, { type SAXParser } from "sax";
import type { ITokenizer } from "strtok3";
import type { FileTypeResult, Detector } from "file-type";
import { parseDoctype, parseEntities } from "./xmlDocTypeParser.js";

type XmlTextEncoding = "utf-8" | "utf-16be" | "utf-16le";

function startsWith(
	array: Uint8Array | number[],
	prefix: Uint8Array | number[],
) {
	if (prefix.length > array.length) {
		return false;
	}
	for (let i = 0; i < prefix.length; i++) {
		if (array[i] !== prefix[i]) {
			return false;
		}
	}
	return true;
}

// Let SAX handle XML syntax; only distinguish a completed root from a partial sample.
function probeXml(text: string): { xml: boolean; incomplete: boolean } {
	// Require a DOCTYPE completion event before accepting a root following a DOCTYPE.
	const misc = /[ \t\r\n]+|<!--[\s\S]*?-->|<\?[\s\S]*?\?>/y;
	let offset = 0;
	while (misc.exec(text)) {
		offset = misc.lastIndex;
	}
	let doctypeComplete = !text.startsWith("<!DOCTYPE", offset);
	let xml = false;
	let invalid = false;
	const parser = sax.parser(true);
	parser.ondoctype = () => {
		doctypeComplete = true;
	};
	parser.onerror = (error) => {
		if (!error.message.startsWith("Invalid character entity")) {
			invalid = true;
		}
	};
	parser.onopentag = () => {
		if (!invalid && doctypeComplete) {
			xml = true;
		}
	};
	parser.write(text);
	return { xml, incomplete: !xml && !invalid };
}

function xmlEncoding(array: Uint8Array): {
	encoding: XmlTextEncoding;
	offset: number;
} {
	if (startsWith(array, [0xef, 0xbb, 0xbf])) {
		return { encoding: "utf-8", offset: 3 };
	}
	if (startsWith(array, [0xfe, 0xff])) {
		return { encoding: "utf-16be", offset: 2 };
	}
	if (startsWith(array, [0xff, 0xfe])) {
		return { encoding: "utf-16le", offset: 2 };
	}
	if (startsWith(array, [0, 60, 0, 63, 0, 120, 0, 109, 0, 108, 0, 32])) {
		return { encoding: "utf-16be", offset: 0 };
	}
	if (startsWith(array, [60, 0, 63, 0, 120, 0, 109, 0, 108, 0, 32, 0])) {
		return { encoding: "utf-16le", offset: 0 };
	}
	return { encoding: "utf-8", offset: 0 };
}

function probeXmlBuffer(array: Uint8Array) {
	const { encoding, offset } = xmlEncoding(array);
	const negative = { xml: false, incomplete: false, encoding, offset };
	const width = encoding === "utf-8" ? 1 : 2;
	let position = offset;
	for (; position + width <= array.length; position += width) {
		const character =
			width === 1
				? array[position]
				: encoding === "utf-16le"
					? array[position] | (array[position + 1] << 8)
					: (array[position] << 8) | array[position + 1];
		if (
			character === 32 ||
			character === 9 ||
			character === 10 ||
			character === 13
		) {
			continue;
		}
		if (character !== 60) {
			return negative;
		}
		break;
	}
	if (position + width > array.length) {
		return { ...negative, incomplete: true };
	}
	let text: string;
	try {
		// A sample may end midway through a character; reject invalid bytes within it.
		text = new TextDecoder(encoding, { fatal: true }).decode(
			array.subarray(offset),
			{ stream: true },
		);
	} catch (error) {
		if (!(error instanceof TypeError)) {
			throw error;
		}
		return negative;
	}
	const probe = text.startsWith("<?xml ")
		? { xml: true, incomplete: false }
		: probeXml(text);
	return { ...probe, encoding, offset };
}

export function isXml(
	array: Uint8Array,
): { xml: true; encoding: XmlTextEncoding; offset: number } | { xml: false } {
	const { xml, encoding, offset } = probeXmlBuffer(array);
	return xml ? { xml: true, encoding, offset } : { xml: false };
}

export const fileType = {
	docBook: {
		ext: "dbk",
		mime: "application/docbook+xml",
	},
	gpx: {
		ext: "gpx",
		mime: "application/gpx+xml",
	},
	musicXml: {
		ext: "musicxml",
		mime: "application/vnd.recordare.musicxml+xml",
	},
	plist: {
		ext: "plist",
		mime: "application/x-plist",
	},
	rdf: {
		ext: "rdf",
		mime: "application/rdf+xml",
	},
	sphericalVideo: {
		ext: "xml",
		mime: "application/x-spherical-video+xml",
	},
	smil: {
		ext: "smil",
		mime: "application/smil+xml",
	},
	svg: {
		ext: "svg",
		mime: "image/svg+xml",
	},
	x3d: {
		ext: "x3d",
		mime: "model/x3d+xml",
	},
} as const satisfies Record<string, FileTypeResult>;

interface IXmlTextDetectorOptions {
	fullScan?: boolean;
}

/**
 * Maps the root element namespace to the corresponding file-type
 */
const namespaceMapping = new Map<string, FileTypeResult>(
	Object.entries({
		"http://www.w3.org/2000/svg": fileType.svg,
		"http://www.w3.org/1999/xhtml": {
			ext: "xhtml",
			mime: "application/xhtml+xml",
		},
		"http://www.opengis.net/kml/2.2": {
			ext: "kml",
			mime: "application/vnd.google-earth.kml+xml",
		},
		"http://www.opengis.net/gml": {
			ext: "gml",
			mime: "application/gml+xml",
		},
		"http://www.w3.org/ns/ttml": {
			ext: "ttml",
			mime: "application/ttml+xml",
		},
		"http://www.w3.org/2001/SMIL20/Language": fileType.smil,
		"http://www.w3.org/2005/Atom": {
			ext: "atom",
			mime: "application/atom+xml",
		},
		"urn:oasis:names:tc:xliff:document:2.0": {
			ext: "xlf",
			mime: "application/xliff+xml",
		},
		"http://docbook.org/ns/docbook": fileType.docBook,
		"http://www.tei-c.org/ns/1.0": {
			ext: "tei",
			mime: "application/tei+xml",
		},
		"http://www.w3.org/1998/Math/MathML": {
			ext: "mml",
			mime: "application/mathml+xml",
		},
		"http://www.topografix.com/GPX/1/0": fileType.gpx,
		"http://www.topografix.com/GPX/1/1": fileType.gpx,
	}),
);

/**
 * Maps the namespace and local name of the root element to the corresponding file-type.
 * Used where the namespace alone is shared with other formats, e.g. RDF.
 */
const qualifiedNameMapping = new Map<string, FileTypeResult>(
	Object.entries({
		"http://www.w3.org/1999/02/22-rdf-syntax-ns# RDF": fileType.rdf,
		// Spherical Video V1: https://github.com/google/spatial-media/blob/master/docs/spherical-video-rfc.md
		"http://www.w3.org/1999/02/22-rdf-syntax-ns# SphericalVideo":
			fileType.sphericalVideo,
	}),
);

/**
 * Namespaces which a DOCTYPE entity may declare, those of both namespace mappings
 */
const knownNamespaces = new Set([
	...namespaceMapping.keys(),
	...Array.from(qualifiedNameMapping.keys(), (key) =>
		key.slice(0, key.lastIndexOf(" ")),
	),
]);

/**
 * Maps the root element name to the corresponding file-type.
 * Used for Non-namespaced XML
 */
const rootNameMapping = new Map<string, FileTypeResult>(
	Object.entries({
		opml: {
			ext: "opml",
			mime: "text/x-opml",
		},
		plist: fileType.plist,
		rss: {
			ext: "rss",
			mime: "application/rss+xml",
		},
		"score-partwise": fileType.musicXml,
		smil: fileType.smil,
		svg: fileType.svg,
	}),
);

/**
 * Maps DOCTYPE public identifier to the corresponding file-type
 */
const docTypeMapping = new Map<string, FileTypeResult>(
	Object.entries({
		"-//OASIS//DTD DocBook XML V4.0//EN": fileType.docBook,
		"-//OASIS//DTD DocBook XML V4.1//EN": fileType.docBook,
		"-//OASIS//DTD DocBook XML V4.2//EN": fileType.docBook,
		"-//OASIS//DTD DocBook XML V4.3//EN": fileType.docBook,
		"-//OASIS//DTD DocBook XML V4.4//EN": fileType.docBook,
		"-//OASIS//DTD DocBook XML V4.5//EN": fileType.docBook,
		"-//Recordare//DTD MusicXML 4.0 Partwise//EN": fileType.musicXml,
		"-//Apple//DTD PLIST 1.0//EN": fileType.plist,
		"ISO//Web3D//DTD X3D 3.3//EN": fileType.x3d,
	}),
);

export class XmlTextDetector {
	private options: IXmlTextDetectorOptions;
	private firstTag: boolean;
	private parser: SAXParser;
	private nesting: number;
	/** Namespaces declared through an entity in the DOCTYPE, by entity name */
	private namespaceEntities = new Map<string, string>();
	/** Namespaces declared on the root element, by prefix */
	private rootNamespaces = new Map<string, string>();
	/** SAX could not resolve an entity reference in the attribute it is reading */
	private unresolvedEntity = false;
	public onEnd: boolean;
	public fileType?: FileTypeResult;

	constructor(options?: IXmlTextDetectorOptions) {
		this.options = options ?? {};
		this.firstTag = true;
		this.onEnd = false;
		// Only the five XML entities are predefined, as HTML entities do not exist in XML.
		// The root element has no ancestors, so its own attributes declare its namespace.
		// Without the xmlns option, SAX emits each attribute right after its value.
		// Positions are not used, and counting them makes each error far more costly.
		this.parser = sax.parser(true, { strictEntities: true, position: false });
		this.nesting = 0;
		this.parser.onerror = (e) => {
			if (e.message.startsWith("Invalid character entity")) {
				// Allow entity reference, clear the error as SAX otherwise throws it on the next write
				this.unresolvedEntity = true;
				this.parser.resume();
				return;
			}
			this.fileType = undefined;
			this.onEnd = true;
		};
		this.parser.onopentagstart = () => {
			this.unresolvedEntity = false;
		};
		this.parser.onattribute = ({ name, value }) => {
			if (this.firstTag && (name === "xmlns" || name.startsWith("xmlns:"))) {
				// SAX leaves an entity it does not know as is, unlike an escaped one, e.g. `&amp;ns;`
				const namespace = this.unresolvedEntity
					? this.resolveEntity(value)
					: value;
				this.rootNamespaces.set(name.slice(6), namespace ?? value);
			}
			this.unresolvedEntity = false;
		};
		this.parser.onopentag = (node) => {
			++this.nesting;
			if (!this.firstTag || this.onEnd) {
				return;
			}
			this.firstTag = false;
			const separator = node.name.indexOf(":");
			const prefix = separator === -1 ? "" : node.name.slice(0, separator);
			const local = node.name.slice(separator + 1);
			const uri = this.rootNamespaces.get(prefix);
			if (uri) {
				// Resolve file-type by root element namespace, and local name where the namespace is shared
				this.fileType =
					qualifiedNameMapping.get(`${uri} ${local}`) ??
					namespaceMapping.get(uri);
			} else if (node.name) {
				// Fall back on element name if there is no namespace
				this.fileType = rootNameMapping.get(node.name.toLowerCase());
			}
			if (this.fileType && !this.options.fullScan) {
				this.onEnd = true;
			}
		};
		this.parser.ondoctype = (rawDocType) => {
			if (this.fileType || this.onEnd) {
				return;
			}
			const docType = parseDoctype(rawDocType);
			if (docType.internalSubset) {
				this.declareNamespaceEntities(docType.internalSubset);
			}
			if (docType.kind === "PUBLIC" && docType.publicId) {
				this.fileType = docTypeMapping.get(docType.publicId);
				if (this.fileType && !this.options.fullScan) {
					this.onEnd = true;
				}
			}
		};
		this.parser.onclosetag = () => {
			--this.nesting;
		};
	}

	/**
	 * Keep the entities declared in the DOCTYPE which hold a known namespace, e.g. for `xmlns="&ns_svg;"`.
	 * SAX leaves an entity it does not know as a literal reference, which `resolveEntity` resolves.
	 * Other entities are never expanded, to avoid entity expansion attacks.
	 */
	private declareNamespaceEntities(internalSubset: string) {
		for (const [name, value] of parseEntities(internalSubset)) {
			if (value && knownNamespaces.has(value)) {
				this.namespaceEntities.set(name, value);
			}
		}
	}

	/**
	 * Resolve a namespace consisting of a single entity reference declared in the DOCTYPE, e.g. `xmlns="&ns_svg;"`.
	 * XML entity names are case-sensitive.
	 */
	private resolveEntity(value: string): string | undefined {
		const reference = /^&([^;]+);$/.exec(value);
		return reference ? this.namespaceEntities.get(reference[1]) : undefined;
	}

	write(text: string) {
		this.parser.write(text);
	}

	close() {
		this.parser.close();
		this.onEnd = true;
	}

	isValid() {
		return this.nesting === 0;
	}
}

export interface XmlDetectorOptions {
	/** Maximum number of bytes inspected, including the BOM. Defaults to 16 KiB. */
	sampleSize?: number;
}

export function createXmlDetector(options: XmlDetectorOptions = {}): Detector {
	const sampleSize = options.sampleSize ?? 16_384;
	if (!Number.isSafeInteger(sampleSize) || sampleSize < 1) {
		throw new RangeError("sampleSize must be a positive safe integer");
	}

	return {
		id: "xml",
		detect: async (tokenizer: ITokenizer) => {
			let sample = new Uint8Array(Math.min(128, sampleSize));
			let length = await tokenizer.peekBuffer(sample, { mayBeLess: true });
			let xmlDetection = probeXmlBuffer(sample.subarray(0, length));
			// Peek beyond long comments/whitespace without consuming non-XML input.
			while (
				!xmlDetection.xml &&
				length === sample.length &&
				sample.length < sampleSize &&
				xmlDetection.incomplete
			) {
				sample = new Uint8Array(Math.min(sample.length * 2, sampleSize));
				length = await tokenizer.peekBuffer(sample, { mayBeLess: true });
				xmlDetection = probeXmlBuffer(sample.subarray(0, length));
			}
			if (xmlDetection.xml) {
				const start = tokenizer.position;
				const xmlTextDetector = new XmlTextDetector();
				const textDecoder = new TextDecoder(xmlDetection.encoding);
				// Parse the bytes already peeked, before reading any further.
				let chunk = sample.subarray(xmlDetection.offset, length);
				let inspected = length;
				let endOfFile = length < sample.length;
				const buffer = new Uint8Array(512);
				while (true) {
					xmlTextDetector.write(textDecoder.decode(chunk, { stream: true }));
					if (xmlTextDetector.onEnd) {
						break;
					}
					if (endOfFile) {
						xmlTextDetector.close();
						break;
					}
					const target = buffer.subarray(0, sampleSize - inspected);
					if (target.length === 0) {
						break;
					}
					// Continue after the bytes inspected, skipping what has been peeked.
					const bytesRead = await tokenizer.readBuffer(target, {
						position: start + inspected,
						mayBeLess: true,
					});
					inspected += bytesRead;
					endOfFile = bytesRead < target.length;
					chunk = target.subarray(0, bytesRead);
				}
				return (
					xmlTextDetector.fileType ?? {
						ext: "xml",
						mime: "application/xml",
					}
				);
			}
		},
	};
}

export const detectXml: Detector = createXmlDetector();

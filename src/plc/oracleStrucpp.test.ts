import { describe, expect, it } from 'vitest'
import { pathSteps } from './oracleShape'
import { parseStrucppHeader, renderStrucppHarness, strucppPlace } from './oracleStrucpp'

// Excerpts of what STruC++ 0.6.2 generated for corpus cases, trimmed to what the driver reads.
// The run tier only executes where STruC++ and g++ do, so its assumptions are pinned here instead.

const ONE_PROGRAM = `namespace strucpp {

class TON {
public:
    // Inputs
    IEC_BOOL IN;
    IEC_TIME PT;
    // Constructor
    TON();
    void operator()();
    virtual ~TON() = default;
};

class Program_MAIN : public ProgramBase {
public:
    // Local variables
    IEC_BOOL EYE;  // AT %IX0.0
    IEC_BOOL GO;
    IEC_TIME ET;
    IEC_DATE D;
    IEC_REAL R;
    IEC_STRING S;
    TON T;

    // Implicit IEC 61131-3 ENO pin (mirrors EN)
    IEC_BOOL ENO = true;

    // Constructor
    Program_MAIN();

    // Run program
    void run() override;
};

class Configuration_CONFIG0 : public ConfigurationInstance {
public:
    // Program instances
    Program_MAIN INST0;

    // Task storage
    TaskInstance tasks_storage[1];
    ProgramBase* task_programs_storage[1];
    // Resource storage
    ResourceInstance resources_storage[1];

    // Constructor
    Configuration_CONFIG0();
    const char* get_name() const override;
};
}`

const TWO_PROGRAMS = `class Program_COUNTER : public ProgramBase {
public:
    IEC_INT N;
    Program_COUNTER();
    void run() override;
};

class Configuration_CELL : public ConfigurationInstance {
public:
    // Program instances
    Program_COUNTER FASTCOUNT;
    Program_COUNTER SLOWCOUNT;
    TaskInstance tasks_storage[2];
    Configuration_CELL();
};`

describe('reading the header STruC++ generates', () => {
  it('finds the configuration, its program instances, and each member with its declared type', () => {
    const f = parseStrucppHeader(ONE_PROGRAM)
    expect(f.configClass).toBe('Configuration_CONFIG0')
    expect(f.instances).toEqual([{ name: 'INST0', cls: 'Program_MAIN' }])
    const main = f.classes.get('Program_MAIN')!.members
    expect(main.get('ET')).toBe('IEC_TIME')
    expect(main.get('EYE')).toBe('IEC_BOOL') // a located variable, its address a trailing comment
    expect(main.get('T')).toBe('TON')
    expect(main.has('PROGRAM_MAIN')).toBe(false) // the constructor is not a member
    expect(f.classes.get('TON')!.members.has('TON')).toBe(false)
  })

  it('lists every instance of a configuration that declares several', () => {
    expect(parseStrucppHeader(TWO_PROGRAMS).instances).toEqual([
      { name: 'FASTCOUNT', cls: 'Program_COUNTER' },
      { name: 'SLOWCOUNT', cls: 'Program_COUNTER' },
    ])
  })

  it('says what is missing rather than guessing', () => {
    expect(() => parseStrucppHeader('class Program_MAIN : public ProgramBase {\npublic:\n    IEC_INT N;\n};')).toThrow(/no `class Configuration_/)
  })
})

describe('the driver for one case', () => {
  const facts = parseStrucppHeader(ONE_PROGRAM)
  const watched = ['et', 'd', 'r', 's', 'go'].map((name) => ({ name, kind: 'int' }))

  it('writes the inputs, advances the clock by dt, runs the due tasks and prints each scan', () => {
    const src = renderStrucppHarness({ name: 'x', steps: [{ in: { go: true, eye: false }, dt: 0.01 }, {}] }, watched, facts)
    expect(src).toContain('static Configuration_CONFIG0 cfg;')
    expect(src).toContain('  cfg.INST0.GO = true;\n  cfg.INST0.EYE = false;\n  advance(0.01);\n  scan();\n  emit();')
    expect(src).toContain('  advance(0.1);') // a step without dt takes the corpus default
    expect(src).toContain('__CURRENT_TIME_NS += ')
    expect(src).toContain('static unsigned long tick = 1;') // numbered as the MATIEC harness numbers them
  })

  it("reads each value back in the corpus's units, by its declared type", () => {
    const src = renderStrucppHarness({ name: 'x', steps: [{}] }, watched, facts)
    expect(src).toContain('"%s\\"ET\\":%.17g", sep, (double)(iec_unwrap(cfg.INST0.ET) / 1e6)') // ns -> ms
    expect(src).toContain('(double)(iec_unwrap(cfg.INST0.D) * 86400000.0)') // days -> ms since 1970
    expect(src).toContain('(double)(iec_unwrap(cfg.INST0.R))')
    expect(src).toContain('emit_string(cfg.INST0.S.get().c_str())')
    expect(src).toContain('%lld", sep, (long long)(iec_unwrap(cfg.INST0.GO))') // a BOOL as 0 / 1
  })

  it('reaches Instance.Name on the instance it names', () => {
    const two = parseStrucppHeader(TWO_PROGRAMS)
    const src = renderStrucppHarness({ name: 'x', steps: [{}] }, [{ name: 'SlowCount.n', kind: 'int' }], two)
    expect(src).toContain('"%s\\"SLOWCOUNT.N\\":%lld", sep, (long long)(iec_unwrap(cfg.SLOWCOUNT.N))')
    expect(src).toContain('  if (!on_a_task(&cfg.FASTCOUNT)) cfg.FASTCOUNT.run();')
  })

  it('stops at the first step that must fault, and refuses what it cannot replay', () => {
    const src = renderStrucppHarness({ name: 'x', steps: [{}, { throws: /x/ }, {}] }, [], facts)
    expect(src.match(/ {2}emit\(\);/g)).toHaveLength(1)
    expect(() => renderStrucppHarness({ name: 'x', steps: [{}] }, [{ name: 'nope', kind: 'int' }], facts)).toThrow(/Program_MAIN has no member NOPE/)
    expect(() => renderStrucppHarness({ name: 'x', steps: [{}] }, [{ name: 't', kind: 'int' }], facts)).toThrow(/its type is TON/)
    expect(() => renderStrucppHarness({ name: 'x', steps: [{ in: { s: 'text' } }] }, [], facts)).toThrow(/only BOOL and numbers/)
  })
})

// A generated header for a program holding an array of structures and a block instance, as STruC++ 0.6.2 wrote it.
const NESTED_HPP = `namespace strucpp {
struct PKG {
    IEC_DINT ID{};
    IEC_INT DEST{};
};
using IEC_PKG = PKG;
enum class MODE { IDLE, RUN };
using IEC_MODE = IEC_ENUM<MODE>;
class TON {
public:
    IEC_BOOL IN;
    IEC_TIME PT;
    IEC_BOOL Q;
    IEC_TIME ET;
    TON();
    void operator()();
    virtual ~TON() = default;
};
class Program_MAIN : public ProgramBase {
public:
    Array1D<PKG, 0, 3> TRACK;
    Array2D<IEC_INT, 1, 2, 0, 2> GRID;
    IEC_MODE MODE;
    PKG ONE;
    TON T;
    IEC_INT I;
    Program_MAIN();
    void run() override;
};
class Configuration_CONFIG0 : public ConfigurationInstance {
public:
    Program_MAIN INST0;
    TaskInstance tasks_storage[1];
    Configuration_CONFIG0();
};
}
`

describe('reaching inside a variable of the generated program', () => {
  const facts = parseStrucppHeader(NESTED_HPP)
  const at = (key: string): unknown => strucppPlace(pathSteps(key)!, facts)

  it("reads a structure type's fields as a class's members", () => {
    expect([...facts.classes.get('PKG')!.members]).toEqual([['ID', 'IEC_DINT'], ['DEST', 'IEC_INT']])
  })

  it('reads an element by its own subscript, a field and a block member', () => {
    expect(at('i')).toEqual({ lvalue: 'cfg.INST0.I', type: 'IEC_INT' })
    expect(at('track[3].id')).toEqual({ lvalue: 'cfg.INST0.TRACK.at(3).ID', type: 'IEC_DINT' })
    expect(at('one.dest')).toEqual({ lvalue: 'cfg.INST0.ONE.DEST', type: 'IEC_INT' })
    expect(at('t.ET')).toEqual({ lvalue: 'cfg.INST0.T.ET', type: 'IEC_TIME' })
    expect(at('INST0.t.Q')).toEqual({ lvalue: 'cfg.INST0.T.Q', type: 'IEC_BOOL' })
  })

  it('reads an element of two dimensions by both subscripts, and an enumeration as a number', () => {
    expect(at('grid[2,1]')).toEqual({ lvalue: 'cfg.INST0.GRID.at(2, 1)', type: 'IEC_INT' })
    expect(at('grid[2]')).toBeNull()
    expect(at('grid[3,1]')).toBeNull()
    expect(at('mode')).toEqual({ lvalue: 'cfg.INST0.MODE', type: 'IEC_ENUM' })
  })

  it('answers nothing for what the program does not hold, a whole aggregate, or a subscript outside the array', () => {
    expect(at('t.prev')).toBeNull()
    expect(at('one')).toBeNull()
    expect(at('track[4].id')).toBeNull()
  })

  it('prints a value by the place and type it was given', () => {
    const cpp = renderStrucppHarness({ name: 'x', steps: [{}] }, [{ name: 't.ET', kind: 'int', lvalue: 'cfg.INST0.T.ET', type: 'IEC_TIME' }], facts)
    expect(cpp).toContain('iec_unwrap(cfg.INST0.T.ET) / 1e6')
  })
})

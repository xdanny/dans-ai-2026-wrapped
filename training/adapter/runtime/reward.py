"""Small verifiable coding tasks. Interpret only a tiny expression grammar."""

from dataclasses import dataclass
import ast
import operator


@dataclass(frozen=True)
class Problem:
    name: str
    question: str
    fields: tuple
    tests: tuple

    def score(self, source):
        tests=[]
        try:
            expr = ast.parse(source.strip(),mode="eval").body
            if len(list(ast.walk(expr)))>100:
                raise ValueError("Too many operations")
            allowed = (ast.Name, ast.Load, ast.Compare, ast.Constant, ast.UnaryOp,
                       ast.BinOp, ast.BoolOp, ast.Or, ast.And, ast.Not, ast.USub, ast.UAdd,
                       *OPS.keys())
            for node in ast.walk(expr):
                if not isinstance(node,allowed):
                    raise ValueError(f"Outside the expression grammar: {type(node).__name__}")
                if isinstance(node,ast.Name) and node.id not in self.fields:
                    raise ValueError(f"Unknown input: {node.id}")
                if isinstance(node,ast.Constant) and type(node.value) not in (int,bool):
                    raise ValueError("Only integer and Boolean constants are accepted")
            for row in self.tests:
                inputs = dict(zip(self.fields,row[:-1]))
                got = calculate(expr,inputs)
                ok = type(got) is bool and got == row[-1]
                tests.append({"input":inputs,"expected":row[-1],"actual":got,"pass":ok})
        except (ValueError,SyntaxError,KeyError,TypeError,ArithmeticError,RecursionError) as exc:
            return {"reward":0,"error":str(exc)[:140],"tests":tests}
        return {"reward":int(all(t["pass"] for t in tests)),"tests":tests}


TASKS = (
    Problem("Two bookings", "The bookings [a,b) and [c,d) overlap only if they share positive time. "
            "An empty or inverted interval never overlaps. Fix the old expression a <= d and c <= b.",
            ("a","b","c","d"),
            ((2,4,3,7,True),(1,3,3,5,False),(1,6,3,3,False),(2,2,1,7,False),
             (4,1,0,9,False),(1,2,-3,1,False),(-5,1,-1,0,True),(5,8,2,4,False))),
    Problem("Night shift", "A daily shift starts at minute start and ends at minute end, excluding end. "
            "All minutes are integers in [0,1440). It can cross midnight. Equal endpoints mean an empty shift. "
            "Return whether minute m belongs to the shift.",("start","end","m"),
            ((480,960,480,True),(480,960,960,False),(1380,60,55,True),(1380,60,61,False),
             (1380,60,1390,True),(400,400,400,False),(400,400,99,False),(0,1,0,True))),
    Problem("Packet order", "A sequence number is an unsigned byte and wraps from 255 to 0. "
            "A new byte b is newer than a if its forward distance modulo 256 is between 1 and 127 inclusive. "
            "A tie and a distance of 128 are both rejected. Replace b > a.",("a","b"),
            ((0,0,False),(0,1,True),(20,147,True),(20,148,False),(255,0,True),(0,255,False),
             (249,112,True),(249,121,False),(20,18,False))),
    Problem("A missed tick", "A counter cycles through 0 to 59 inclusive. Moving forward from prev "
            "to now, did we cross tick target? Count the arrival, exclude the departure. Equal readings "
            "mean no movement. There is at most one wrap.",("prev","now","target"),
            ((5,10,5,False),(5,10,10,True),(58,2,1,True),(58,2,58,False),(58,2,59,True),
             (2,2,2,False),(2,2,1,False),(20,25,30,False),(5,4,0,True))),
)
SYSTEM = ("Return one Python boolean expression only. No markdown, prose, assignment or return keyword. "
          "Use the given integer variables, integer constants, arithmetic (+, -, %, //), comparisons, "
          "and, or, not, and parentheses. Chained comparisons are allowed. Do not call functions.")
OPS={ast.Eq:operator.eq,ast.NotEq:operator.ne,ast.Lt:operator.lt,ast.LtE:operator.le,
     ast.Gt:operator.gt,ast.GtE:operator.ge,ast.Add:operator.add,ast.Sub:operator.sub,
     ast.Mod:operator.mod,ast.FloorDiv:operator.floordiv}


def calculate(node,env):
    if isinstance(node,ast.Constant) and type(node.value) in (bool,int):
        return node.value
    if isinstance(node,ast.Name):
        return env[node.id]
    if isinstance(node,ast.BoolOp):
        result=None
        for child in node.values:
            result=calculate(child,env)
            if bool(result)==isinstance(node.op,ast.Or):
                break
        return result
    if isinstance(node,ast.UnaryOp):
        fn={ast.Not:operator.not_,ast.USub:operator.neg,ast.UAdd:operator.pos}[type(node.op)]
        return fn(calculate(node.operand,env))
    if isinstance(node,ast.Compare):
        left=calculate(node.left,env)
        for op,other in zip(node.ops,node.comparators):
            right=calculate(other,env)
            if not OPS[type(op)](left,right):
                return False
            left=right
        return True
    if isinstance(node,ast.BinOp):
        return OPS[type(node.op)](calculate(node.left,env),calculate(node.right,env))
    raise ValueError(f"Outside the expression grammar: {type(node).__name__}")

-- CoSQL 1.0, Yu et al., CC BY-SA 4.0. Reduced to columns used in this dialogue.
CREATE TABLE Student (StuID INTEGER);
INSERT INTO Student VALUES
    (1001),
    (1002),
    (1003),
    (1004),
    (1005),
    (1006),
    (1007),
    (1008),
    (1009),
    (1010),
    (1011),
    (1012),
    (1014),
    (1015),
    (1016),
    (1017),
    (1018),
    (1019),
    (1020),
    (1021),
    (1022),
    (1023),
    (1024),
    (1025),
    (1026),
    (1027),
    (1028),
    (1029),
    (1030),
    (1031),
    (1032),
    (1033),
    (1034),
    (1035);

CREATE TABLE Has_Pet (StuID INTEGER, PetID INTEGER);
INSERT INTO Has_Pet VALUES
    (1001, 2001),
    (1002, 2002),
    (1002, 2003);

CREATE TABLE Pets (PetID INTEGER, PetType VARCHAR(20));
INSERT INTO Pets VALUES
    (2001, 'cat'),
    (2002, 'dog'),
    (2003, 'dog');

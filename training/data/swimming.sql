-- CoSQL 1.0, Yu et al., CC BY-SA 4.0. Reduced to columns used in this dialogue.
CREATE TABLE swimmer (ID INT, name TEXT);
INSERT INTO swimmer VALUES
    (7, 'Przemysław Stańczyk'),
    (4, 'Craig Stevens'),
    (5, 'Federico Colbertaldo'),
    (8, 'Sébastien Rouault'),
    (1, 'Sergiy Fesenko'),
    (2, 'Grant Hackett'),
    (6, 'Ryan Cochrane'),
    (3, 'Oussama Mellouli');

CREATE TABLE record (ID INT, Swimmer_ID INT);
INSERT INTO record VALUES
    (1, 1),
    (2, 1),
    (3, 3),
    (4, 4),
    (5, 1),
    (6, 6),
    (7, 5),
    (8, 2),
    (9, 3),
    (10, 4),
    (11, 4),
    (12, 3),
    (13, 4);

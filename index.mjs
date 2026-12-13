import express from 'express';
import mysql from 'mysql2/promise';
import bcrypt from 'bcrypt';
import session from 'express-session'

const app = express();

app.set('view engine', 'ejs');
app.use(express.static('public'));

app.use(express.urlencoded({ extended: true }));

const pool = mysql.createPool({
    host: "mkorvuw3sl6cu9ms.cbetxkdyhwsb.us-east-1.rds.amazonaws.com",
    user: "p8i00djo9ywgn9oj",
    password: "a8tvefeif236p8va",
    database: "qk24r961ww1v9hrc",
    connectionLimit: 10,
    waitForConnections: true
});

app.set('trust proxy', 1) //trust proxy first
app.use(session({
    secret: 'keyboard-cat', //password for lockbox holding every session - realistically should be set to update periodically
    resave: false,
    saveUninitialized: true,
}))


async function apiCall(animalName) {
    try {
        const url = `https://api.api-ninjas.com/v1/animals?name=${encodeURIComponent(animalName)}`;
        const response = await fetch(url, {
            headers: { "X-Api-Key": "PgEjau55FXxDODpT8vPt4yb579b09FreozhoBSRr" },
        });

        if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
        }

        const factData = await response.json();
        console.log(factData);

        return factData;

    } catch (err) {
        console.log('error accessing API endpoint');
        return [];
    }
}

async function animalsAndFacts(regionKey) {
    let query = 'SELECT * FROM Animals WHERE regionID = ?';
    let params = [regionKey];

    const [rows] = await pool.query(query, params);
    for (let i = 0; i < rows.length; i++) {
        rows[i].facts = await apiCall(rows[i].name);
    }
    return rows;
}

function getDiets(animalList) {
    let diets = [];
    for (let animal of animalList) {
        let diet = animal.facts[0].characteristics.diet;
        if (!diets.includes(diet)) {
            diets.push(diet);
        }
    }

    let diets_obj = {diets: diets};
    return diets_obj;
}

function getRegionId(region) {
    let id = -1;

    if (region == "North America") {
        id = 1;
    } else if (region == "South America") {
        id = 1;
    } else if (region == "Africa") {
        id = 3;
    } else if (region == "Eurasia") {
        id = 4;
    } else if (region == "Australia") {
        id = 5;
    }

    return id;
}

function getRegionName(regionKey) {
    let region = "";

    if (regionKey == 1){
        region = "North America";
    } else if (regionKey == 2) {
        region = "South America";
    } else if (regionKey == 3) {
        region = "Africa";
    } else if (regionKey == 4) {
        region = "Eurasia";
    } else if (regionKey == 5) {
        region = "Australia";
    }

    return region;
}

async function setAnimals(region) {
    const animalsFetched = await animalsAndFacts(getRegionId(region));
    for (let i = 0; i < animalsFetched.length; i++) {
        animalsFetched[i].facts = await apiCall(animalsFetched[i].name);
    }

    return animalsFetched;
}

//routes
app.get('/', (req, res) => {
    res.render('home.ejs', { redirect: false, logout: false });
});

app.get('/login', (req, res) => {
    res.render('login.ejs', { error: {} });
});

app.post('/login', async (req, res) => {
    //retireving entered information
    let username = req.body.username;
    let password = req.body.password;

    // const animals = await animalsAndFacts();

    //select user that matches entered username
    let checkUserQuery =
        `SELECT * FROM Accounts 
    WHERE username = ?`;

    let params = [username];
    let [rows] = await pool.query(checkUserQuery, params);

    //if no user is found... they typed in the wrong one
    if (rows.length > 0 && await bcrypt.compare(password, rows[0].password)) {

        req.session.authenticated = true;
        req.session.role = 'admin';
        req.session.username = username; //can add more of these

        // let query = 'SELECT * FROM Animals';
        // const [rows] = await pool.query(query);
        // console.log(rows);
        res.redirect('/regionMap');
    } else {
        let error = "Username or password is incorrect";
        res.render('login.ejs', { error: error });
    }

    //only if they have the correct username and password will it let them see the homepage
})

/* Filter the results by diet */
app.post('/diet-filter', async (req, res) => {
    let diet = req.body.diets;
    let region = req.body.region;

    // Refetch animals by region and setup information
    let animalsFetched = await setAnimals(region);

    // Filter rendered animals by chosen diet
    let animalsArray = [];
    for (let i = 0; i < animalsFetched.length; i++) {
        if (animalsFetched[i].facts[0].characteristics.diet == diet) {
            animalsArray.push(animalsFetched[i]);
        }
    }

    let diets = getDiets(animalsFetched);

    res.render('animalList.ejs', {animals: animalsArray, region, diets});
})

app.post('/refreshList', async (req, res) => {
    let region = req.body.region;

    // Refetch animals by region
    let animalsFetched = await setAnimals(region);

    let diets = getDiets(animalsFetched);

    res.render('animalList.ejs', {animals: animalsFetched, region, diets});
});

app.get('/newUser', (req, res) => {
    res.render('newUser.ejs');
})

app.post('/createUser', async (req, res) => {
    let username = req.body.username;
    let password = req.body.password;

    let createUserSql = `INSERT INTO Accounts (username, password) VALUES (?, ?)`;

    let hashedPassword = await bcrypt.hash(password, 10);

    let params = [username, hashedPassword];

    const [rows] = await pool.query(createUserSql, params);

    res.redirect('/login');
});

//this endpoint should contact the database
//and update a animal so it's liked
app.get('/likeAnimal', async (req, res) => {
    //retrieve which animal we're liking
    let animalKey = req.query.animalKey;

    try {
        //needs to be a sql query that actually
        //updates whether the record is liked or not
        /* TODO: write the sql to like the quote */
        let likeSql = "UPDATE Animals SET likes = likes + 1 WHERE animalKey = ?";
        let params = [animalKey];
        const [rows] = await pool.query(likeSql, params);

        //the save worked
        //send a message to the user that save was successful
        res.json({ successful: true });
    } catch (err) {
        //the quote like failed to save
        res.json({ successful: false });
    }
});

app.get('/unlikeAnimal', async (req, res) => {
    //retrieve which animal we're liking
    let animalKey = req.query.animalKey;

    try {
        //needs to be a sql query that actually
        //updates whether the record is liked or not
        /* TODO: write the sql to like the quote */
        let unlikeSql = "UPDATE Animals SET likes = likes - 1 WHERE animalKey = ?";
        let params = [animalKey];
        const [rows] = await pool.query(unlikeSql, params);

        //the save worked
        //send a message to the user that save was successful
        res.json({ successful: true });
    } catch (err) {
        //the quote like failed to save
        res.json({ successful: false });
    }
});

app.get('/regionMap', isUserAuthenticated, async (req, res) => {
    res.render('regionMap.ejs');
})


app.get('/animalList', isUserAuthenticated, async (req, res) => {
    let regionKey = req.query.regionKey;
    let region = getRegionName(regionKey)

    let animals = await setAnimals(region);
    //console.log(animals)

    let diets = getDiets(animals);
    //console.log(diets)

    res.render('animalList.ejs', { animals, region, diets});
});

app.get('/logout', isUserAuthenticated, async (req, res) => {
    //destroys session assigned to user
    req.session.destroy(callback => {
        //this is what happens after the session is destroyed
        res.render('home.ejs', { redirect: false, logout: true });
    })
})

app.get("/dbTest", async (req, res) => {
    try {
        const [rows] = await pool.query("SELECT CURDATE()");
        res.send(rows);
    } catch (err) {
        console.error("Database error:", err);
        res.status(500).send("Database error!");
    }
});//dbTest

app.listen(3000, () => {
    console.log("Express server running")
});

//function to check that the user is authenticated
function isUserAuthenticated(req, res, next) {
    if (req.session.authenticated) {
        next();
    } else {
        res.render('home.ejs', { redirect: true, logout: false });
    }
}

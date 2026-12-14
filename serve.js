const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const { parse } = require("csv-parse");

const app = express();
let corsOptions = {
   origin : ['*'],
}
app.use(cors(corsOptions));

app.get('/', (req, res, next) => {
    res.sendFile(path.join(__dirname,'data-usage.html'));
})

app.get('/data', (req, res, next) => {
    const energyData = [];
    const file = path.join(__dirname,"data","energy_data_"+req.query.date+".csv");
    if (fs.existsSync(file)) {
        fs.createReadStream(file)
            .pipe(parse({ delimiter: ",", from_line: 2 }))
            .on("data", function (row) {
                energyData.push(row);
            })
            .on("end", function () {
                return res.send(energyData);
            })
            .on("error", function (error) {
                console.error(error.message);
            });
    }
    else {
        console.error("File "+file+" not found");
        res.sendStatus(404);
    }
})

app.get('/sum', (req, res) => {
    const energyData = [];
    // const file = path.join(__dirname,"data","energy_sum_"+req.query.date+".csv");
    // if (fs.existsSync(file)) {
    //     fs.createReadStream(file)
    //         .pipe(parse({ delimiter: ",", from_line: 2 }))
    //         .on("data", function (row) {
    //             energyData.push(row);
    //         })
    //         .on("end", function () {
    //             return res.send(energyData);
    //         })
    //         .on("error", function (error) {
    //             console.error(error.message);
    //         });
    // }
    // else {
    //     console.error("File "+file+" not found");
    //     res.sendStatus(404);
    // }
    fetch('http://192.168.0.90/cm?cmnd=Status%208')
    .then(result => {
        return result.json();
    })
    .then(json => {
        data = []
        data[0] = json["StatusSNS"]["ENERGY"]["Yesterday"];
        data[1] = json["StatusSNS"]["ENERGY"]["Today"];
        data[2] = json["StatusSNS"]["ENERGY"]["Total"];
        return res.send(data);
    })
    .catch(err => { 
        console.error("Error: "+err);
    });
})

const port = 8080;
app.listen(port, () => {
    console.log("listening on "+port);
})